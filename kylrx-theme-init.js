/*
 * Applies the colour theme before the page paints, and offers the switch.
 *
 * Loaded synchronously in <head>, ahead of the stylesheets, with no imports. If it ran
 * any later - after DOMContentLoaded, or as a module - the page would paint once in the
 * default theme and then repaint, which is the flash of the wrong theme the brief rules
 * out.
 *
 * Dark is the default for a first visit, as the brief specifies. Once a person chooses,
 * their choice is remembered on this device.
 */
/*
 * Late "page ready" listeners still run.
 *
 * firebase-config.js waits for the web config (a top-level await on a fetch), so every module
 * that imports it - and every page script inside such a module - starts after the page has
 * finished parsing. A listener such a script adds for DOMContentLoaded (or load) then never
 * fires: Bank Verifications sat on "Fetching verification requests..." and "Loading..." for
 * good. A listener added after its event has fired is run straight away instead.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof setTimeout !== 'function' || window.__kylrxLateReady) return;
  window.__kylrxLateReady = true;
  var fired = { DOMContentLoaded: document.readyState !== 'loading', load: document.readyState === 'complete' };
  document.addEventListener('DOMContentLoaded', function () { fired.DOMContentLoaded = true; }, true);
  window.addEventListener('load', function () { fired.load = true; fired.DOMContentLoaded = true; }, true);
  function patch(target, types) {
    var add = target.addEventListener;
    target.addEventListener = function (type, listener, options) {
      if (types.indexOf(type) !== -1 && fired[type] && listener) {
        var self = this;
        setTimeout(function () {
          var ev = { type: type, target: self, currentTarget: self, preventDefault: function () {}, stopPropagation: function () {} };
          try { typeof listener === 'function' ? listener.call(self, ev) : listener.handleEvent(ev); }
          catch (err) { console.error('[page ready] a late ' + type + ' handler failed:', err); }
        }, 0);
        return;
      }
      return add.call(this, type, listener, options);
    };
  }
  patch(document, ['DOMContentLoaded']);
  patch(window, ['DOMContentLoaded', 'load']);
})();

/*
 * API calls wait for the sign-in token.
 *
 * firebase-config.js adds the signed-in user's token to every same-origin /api/ call by
 * wrapping fetch, and marks itself with window.__kylrxTenantFetch. It loads as a module
 * (top-level await on the web config), so it is installed after DOMContentLoaded. Pages
 * whose plain scripts start calling the API on DOMContentLoaded - the Workflow Builder,
 * Automation Builder, Notification Center, Alert Builder, Assignment Matrix, Bulk Trigger
 * and the goals pages - sent those first calls without a token, the server refused them
 * with 401, and the pages showed no data or their built-in samples.
 *
 * Here, a /api/ call made before the wrapper exists waits for it (at most 10s, and only on
 * a page that has module scripts, where it can arrive), then goes out through it.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof window.fetch !== 'function' || window.__kylrxFetchWaits) return;
  window.__kylrxFetchWaits = true;
  var nativeFetch = window.fetch.bind(window);
  var gaveUp = false;
  var waiting = null;
  function isOwnApi(input) {
    try {
      var raw = typeof input === 'string' ? input : (input instanceof URL ? input.href : input && input.url);
      var u = new URL(raw, window.location.href);
      return u.origin === window.location.origin && u.pathname.indexOf('/api/') === 0;
    } catch (_) { return false; }
  }
  function tokenWrapperReady() {
    if (!waiting) {
      waiting = new Promise(function (resolve) {
        var started = Date.now();
        (function check() {
          if (window.__kylrxTenantFetch) return resolve();
          if (Date.now() - started > 10000) { gaveUp = true; return resolve(); }
          setTimeout(check, 25);
        })();
      });
    }
    return waiting;
  }
  function waitingFetch(input, init) {
    if (window.__kylrxTenantFetch || gaveUp || !isOwnApi(input) || !document.querySelector('script[type="module"]')) {
      return nativeFetch(input, init);
    }
    return tokenWrapperReady().then(function () {
      // the wrapper wraps this function, so call it, not this, once it is in place
      var current = window.fetch;
      return (current !== waitingFetch && window.__kylrxTenantFetch ? current : nativeFetch)(input, init);
    });
  }
  window.fetch = waitingFetch;
})();

/*
 * Icons are drawn once.
 *
 * lucide.createIcons() draws every element carrying data-lucide, and the SVG it draws keeps
 * that attribute - so each call redrew every icon on the page (187 on the dashboard, ~11ms a
 * time), and pages call it after nearly every change: opening New Personnel redrew the page's
 * icons enough times to take ~0.8s. Worse, kylrx-icons.js redraws whenever an icon is added,
 * and the redrawn SVGs counted as added icons, so idle pages redrew ~45 times a second.
 *
 * createIcons is wrapped as soon as Lucide loads: SVGs already drawn under their current name
 * (data-kx-drawn) are set aside during the call, so only new icons, and icons whose name was
 * changed to swap them, are drawn.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.__kylrxIconsOnce) return;
  window.__kylrxIconsOnce = true;
  var DRAWN = 'data-kx-drawn';
  var HOLD = 'data-kx-lucide-hold';

  function wrap(lucide) {
    if (!lucide || typeof lucide.createIcons !== 'function' || lucide.createIcons.__drawsOnce) return lucide;
    var original = lucide.createIcons;
    var once = function () {
      var held = document.querySelectorAll('svg[' + DRAWN + ']');
      var setAside = [];
      for (var i = 0; i < held.length; i++) {
        var el = held[i];
        var name = el.getAttribute('data-lucide');
        if (name && name === el.getAttribute(DRAWN)) {
          el.setAttribute(HOLD, name);
          el.removeAttribute('data-lucide');
          setAside.push(el);
        }
      }
      try {
        return original.apply(this, arguments);
      } finally {
        for (var j = 0; j < setAside.length; j++) {
          setAside[j].setAttribute('data-lucide', setAside[j].getAttribute(HOLD));
          setAside[j].removeAttribute(HOLD);
        }
        var drawn = document.querySelectorAll('svg[data-lucide]');
        for (var k = 0; k < drawn.length; k++) {
          var n = drawn[k].getAttribute('data-lucide');
          if (drawn[k].getAttribute(DRAWN) !== n) drawn[k].setAttribute(DRAWN, n);
        }
      }
    };
    once.__drawsOnce = true;
    try { lucide.createIcons = once; } catch (_) { /* frozen module namespace: leave it */ }
    return lucide;
  }

  // Lucide's browser build assigns window.lucide when it loads, after this script, and fills
  // in createIcons only after assigning the object - so it is wrapped on first use, not on set.
  var current = window.lucide;
  try {
    Object.defineProperty(window, 'lucide', {
      configurable: true,
      get: function () { return current ? wrap(current) : current; },
      set: function (v) { current = v; }
    });
  } catch (_) { /* not redefinable: icons still work, just without the saving */ }
})();

/*
 * Popups close.
 *
 * Every page opens and closes its dialogs, drawers and side panels its own way, and several
 * had no Escape at all (the Customization panel, BU Rules, Org Chart ...) or an X whose handler
 * left the popup on screen. Two rules for every page:
 *   - Escape closes the topmost popup, through its own X where it has one.
 *   - If a popup's X is pressed and the popup is still showing shortly after, it is closed.
 * "X" means a control labelled close/dismiss, or an x icon in the popup's header - not an x
 * that removes a row or a chip inside it.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined' || window.__kylrxPopupsClose) return;
  window.__kylrxPopupsClose = true;

  var POPUP = '.modal-overlay, [role="dialog"], [aria-modal="true"], dialog[open], .drawer, [class*="drawer"], [class*="slide-over"], .config-sidebar, .modal, [class*="-modal"], [class*="modal-"], [class*="offcanvas"], [class*="popup"]';
  var X_ICON = '[data-lucide="x"], svg.lucide-x, .fa-xmark, .fa-times, .fa-close';

  function showing(el) {
    var r = el.getBoundingClientRect();
    if (r.width < 100 || r.height < 60) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) return false;
    for (var n = el; n && n !== document.documentElement; n = n.parentElement) {
      var c = getComputedStyle(n);
      if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) < 0.05) return false;
    }
    var p = getComputedStyle(el).position;
    return p === 'fixed' || p === 'absolute' || el.tagName === 'DIALOG';
  }

  // Many popups have no class or role at all - a full-screen layer with inline
  // position:fixed (the attendance pages' request forms, for one). A large fixed layer
  // directly on <body>, or styled fixed inline, counts as a popup too.
  var LAYER = 'body > *, [style*="position:fixed"], [style*="position: fixed"]';
  function isLayer(el) {
    if (el.matches(POPUP)) return true;
    if (getComputedStyle(el).position !== 'fixed') return false;
    var r = el.getBoundingClientRect();
    return r.width * r.height > 60000 && r.height > 150;
  }

  // Outermost popups showing now, topmost (highest z-index, then latest in the page) last.
  // Anything already showing once the page has loaded is part of the page, not a popup.
  function openPopups() {
    var all = Array.prototype.filter.call(document.querySelectorAll(POPUP + ', ' + LAYER), function (el) {
      return !el.hasAttribute('data-kx-resident') && isLayer(el) && showing(el);
    });
    var outer = all.filter(function (el) { return !all.some(function (o) { return o !== el && o.contains(el); }); });
    return outer.map(function (el, i) { return { el: el, z: parseInt(getComputedStyle(el).zIndex, 10) || 0, i: i }; })
      .sort(function (a, b) { return a.z - b.z || a.i - b.i; })
      .map(function (x) { return x.el; });
  }

  function isCloseControl(el, popup) {
    if (!el || el === popup) return false;
    var label = ((el.getAttribute('aria-label') || '') + ' ' + (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + (el.getAttribute('data-close') !== null ? 'close' : '') + ' ' + (el.getAttribute('data-dismiss') || '')).toLowerCase();
    if (/(^|[\s_-])(close|dismiss)/.test(label)) return true;
    var text = (el.textContent || '').trim();
    var xLike = text === '×' || text === '✕' || text === '✖' || el.matches(X_ICON) || !!el.querySelector(X_ICON);
    if (!xLike || text.length > 2) return false;
    // an x in the header (top 110px) closes the popup; one further down removes something inside it
    var box = (popup.querySelector('.modal, [class*="modal-content"], [class*="drawer-panel"], [class*="panel"]') || popup).getBoundingClientRect();
    return el.getBoundingClientRect().top - Math.max(box.top, 0) < 110;
  }

  function closeControlOf(popup) {
    var cands = popup.querySelectorAll('button, [role="button"], [onclick], [data-close], [aria-label], .close, [class*="close"], ' + X_ICON);
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i].closest('button, [role="button"], [onclick], [data-close], a') || cands[i];
      if (popup.contains(c) && isCloseControl(c, popup) && showing(popup)) {
        var r = c.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return c;
      }
    }
    return null;
  }

  var SHOWN_CLASSES = ['active', 'open', 'show', 'visible', 'is-open', 'is-active', 'in', 'opened'];

  function forceClose(popup) {
    SHOWN_CLASSES.forEach(function (k) { popup.classList.remove(k); });
    if (popup.tagName === 'DIALOG' && typeof popup.close === 'function') { try { popup.close(); } catch (_) {} }
    // Shown with an inline style (style.display = 'flex'): hide it the same way. Removing the
    // class alone only faded it out and left an invisible layer that swallowed every click.
    if (popup.style.display && popup.style.display !== 'none') popup.style.display = 'none';
    setTimeout(function () {
      // shown some other way and still showing: hide it, until the page shows it again
      if (showing(popup)) { popup.style.display = 'none'; popup.setAttribute('data-kx-forced-hidden', ''); }
      if (!openPopups().length) document.body.style.overflow = '';
    }, 350);
  }

  // A popup hidden by forceClose's last resort is shown again when the page re-opens it by class
  if (typeof MutationObserver === 'function') {
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var el = records[i].target;
        if (!el.hasAttribute || !el.hasAttribute('data-kx-forced-hidden')) continue;
        for (var k = 0; k < SHOWN_CLASSES.length; k++) {
          if (el.classList.contains(SHOWN_CLASSES[k])) { el.style.display = ''; el.removeAttribute('data-kx-forced-hidden'); break; }
        }
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'], subtree: true });
  }

  window.addEventListener('load', function () {
    setTimeout(function () {
      openPopups().forEach(function (el) { el.setAttribute('data-kx-resident', ''); });
    }, 800);
  });

  /*
   * Pages style .modal-overlay as transparent until it has .active. Openers that only set
   * style.display (Custom Apps, Policy Center's Firebase details) left an invisible layer over
   * the page that swallowed every click. When an overlay goes from display:none to shown
   * without .active and is still transparent a moment later, it gets .active. Only that
   * "just shown" change counts, so a page closing its own popup is never undone.
   */
  if (typeof MutationObserver === 'function') {
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var el = records[i].target;
        if (!el.classList || !el.classList.contains('modal-overlay') || el.classList.contains('active')) continue;
        // hidden before: inline display:none, or no inline display at all (the stylesheet hides it)
        var old = records[i].oldValue || '';
        var wasHidden = /display:\s*none/.test(old) || !/display:/.test(old);
        if (!wasHidden || !el.style.display || el.style.display === 'none') continue;
        (function (overlay) {
          setTimeout(function () {
            if (overlay.classList.contains('active') || overlay.style.display === 'none') return;
            if (Number(getComputedStyle(overlay).opacity) < 0.05) overlay.classList.add('active');
          }, 60);
        })(el);
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'], attributeOldValue: true, subtree: true });
  }

  // Escape: the topmost popup, after the page's own handlers have had their turn
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    var before = openPopups();
    if (!before.length) return;
    // decide once the page's own Escape handling and its closing animation (~300ms) are done;
    // checking sooner could press the X of a panel already closing and toggle it open again
    setTimeout(function () {
      var now = openPopups();
      if (now.length < before.length) return;            // the page closed one itself
      var top = now[now.length - 1];
      if (!top) return;
      var x = closeControlOf(top);
      if (x) x.click();
      setTimeout(function () { if (openPopups().indexOf(top) !== -1) forceClose(top); }, 450);
    }, 400);
  });

  // X: if the page's handler leaves the popup showing, close it
  // a quick look before any layout work: most clicks are not on a close control
  function mightClose(t) {
    for (var n = t, k = 0; n && n.nodeType === 1 && k < 4; n = n.parentElement, k++) {
      var label = ((n.getAttribute('aria-label') || '') + ' ' + (n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + (n.hasAttribute('data-close') ? ' close' : '')).toLowerCase();
      if (/(^|[\s_-])(close|dismiss)/.test(label)) return true;
      var text = (n.textContent || '').trim();
      if (text === '×' || text === '✕' || text === '✖' || (text.length <= 2 && (n.matches(X_ICON) || n.querySelector(X_ICON)))) return true;
    }
    return false;
  }

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (!t || !mightClose(t)) return;
    var popups = openPopups();
    for (var i = popups.length - 1; i >= 0; i--) {
      var p = popups[i];
      if (!p.contains(t)) continue;
      var ctl = t.closest('button, [role="button"], [onclick], [data-close], a, span, div, i, svg');
      for (var n = ctl; n && n !== p; n = n.parentElement) {
        if (isCloseControl(n, p)) {
          setTimeout(function () { if (openPopups().indexOf(p) !== -1) forceClose(p); }, 450);
          return;
        }
        if (n.matches && n.matches('button, [role="button"], a')) break;   // stop at the clicked control
      }
      return;
    }
  }, true);
})();

(function () {
  'use strict';

  var KEY = 'kylrx_theme';                 // 'dark' | 'light'

  function stored() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : null;
    } catch (_) {
      return null;                         // private window, or site data blocked
    }
  }

  function apply(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  /*
   * System themes: a colour palette on top of dark or light (kylrx-theme.css,
   * [data-palette]). Midnight and Solid White are the plain dark and light themes. The
   * choice applies across the whole app, like dark/light, and is set before paint.
   */
  var PALETTE_KEY = 'kylrx_palette';
  var THEMES = [
    { id: 'midnight',      name: 'Midnight',      mode: 'dark',  swatch: ['#111214', '#1C1E20', '#60A5FA'] },
    { id: 'white',         name: 'Solid White',   mode: 'light', swatch: ['#F4F5F3', '#FFFFFF', '#2563EB'] },
    { id: 'glass',         name: 'Glassmorphism', label: 'Glass', mode: 'dark',  swatch: ['#0B1020', '#2A3156', '#A5B4FC'] },
    { id: 'ocean',         name: 'Ocean',         mode: 'dark',  swatch: ['#0B1220', '#111A2E', '#38BDF8'] },
    { id: 'aurora',        name: 'Aurora',        mode: 'dark',  swatch: ['#110E1B', '#1A1530', '#A78BFA'] },
    { id: 'forest',        name: 'Forest',        mode: 'dark',  swatch: ['#0C1410', '#132019', '#34D399'] },
    { id: 'sunrise',       name: 'Sunrise',       mode: 'light', swatch: ['#FBF6EF', '#FFFFFF', '#F97316'] },
    { id: 'arctic',        name: 'Arctic',        mode: 'light', swatch: ['#F2F6FB', '#FFFFFF', '#0F766E'] },
    { id: 'high-contrast', name: 'High Contrast', mode: 'dark',  swatch: ['#000000', '#0A0A0A', '#FFE600'] }
  ];
  function themeById(id) {
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i];
    return null;
  }
  function storedPalette() {
    try { return themeById(localStorage.getItem(PALETTE_KEY)); } catch (_) { return null; }
  }
  function clearPalette() {
    var root = document.documentElement;
    if (typeof root.removeAttribute === 'function') root.removeAttribute('data-palette');
  }
  function applyPalette(t) {
    apply(t.mode);
    if (t.id === 'midnight' || t.id === 'white') clearPalette();
    else document.documentElement.setAttribute('data-palette', t.id);
  }

  // Before paint: the stored system theme, else the stored dark/light choice, or dark.
  var startTheme = storedPalette();
  if (startTheme && (!stored() || stored() === startTheme.mode)) applyPalette(startTheme);
  else apply(stored() || 'dark');

  /*
   * Which portal this page belongs to, from its file name, so the four portals can be
   * told apart at a glance (kylrx-theme.css gives each its own marker colour). Set
   * before paint like the theme, so it never flickers.
   */
  function portalOf(pathname) {
    var file = String(pathname || '').split('/').pop().toLowerCase();
    if (/^(login|signup|index|employee-login|manager-login|hrms-login|forgot|reset)/.test(file) || file === '') return 'public';
    if (/^manager-/.test(file)) return 'manager';
    if (/^employee-/.test(file)) return 'employee';
    if (/^hrms-/.test(file)) return 'hr';
    return 'admin';
  }
  try { document.documentElement.setAttribute('data-portal', portalOf(location.pathname)); } catch (_) {}

  function changed() {
    paint();
    // Charts and anything else that reads colours in script can redraw.
    try { window.dispatchEvent(new CustomEvent('kylrx-theme-change', { detail: { theme: current(), palette: currentTheme() } })); } catch (_) {}
  }

  // The dark/light switch: plain dark or light (a palette belongs to one of the two)
  function set(theme) {
    if (theme !== 'light' && theme !== 'dark') return;
    try { localStorage.setItem(KEY, theme); localStorage.setItem(PALETTE_KEY, theme === 'dark' ? 'midnight' : 'white'); } catch (_) {}
    apply(theme);
    clearPalette();
    changed();
  }

  // A system theme by id (see THEMES)
  function setTheme(id) {
    var t = themeById(id === 'dark' ? 'midnight' : id === 'light' ? 'white' : id);
    if (!t) return false;
    try { localStorage.setItem(KEY, t.mode); localStorage.setItem(PALETTE_KEY, t.id); } catch (_) {}
    applyPalette(t);
    changed();
    return true;
  }

  function currentTheme() {
    var p = document.documentElement.getAttribute('data-palette');
    return p && themeById(p) ? p : (current() === 'dark' ? 'midnight' : 'white');
  }

  /*
   * The theme picker: a swatch button per system theme, rendered into every
   * .kylrx-theme-picker on the page (the Customization panel and the employee pages'
   * settings), so all of them offer the same themes and stay in step.
   */
  function renderPickers() {
    if (typeof document.querySelectorAll !== 'function') return;
    var boxes = document.querySelectorAll('.kylrx-theme-picker');
    var now = currentTheme();
    for (var b = 0; b < boxes.length; b++) {
      var box = boxes[b];
      if (!box.getAttribute('role')) { box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', 'System theme'); }
      var html = '';
      for (var i = 0; i < THEMES.length; i++) {
        var t = THEMES[i];
        var on = t.id === now;
        html += '<button type="button" class="kylrx-theme-option' + (on ? ' is-active' : '') + '" role="radio" aria-checked="' + on + '" data-kylrx-theme="' + t.id + '" title="' + t.name + '" aria-label="' + t.name + '">' +
          '<span class="kylrx-theme-swatch" aria-hidden="true" style="background:' + t.swatch[0] + '">' +
          '<span style="background:' + t.swatch[1] + '"></span><span style="background:' + t.swatch[2] + '"></span></span>' +
          '<span class="kylrx-theme-name">' + (t.label || t.name) + '</span></button>';
      }
      box.innerHTML = html;
    }
  }
  document.addEventListener('click', function (e) {
    var opt = e.target && e.target.closest ? e.target.closest('[data-kylrx-theme]') : null;
    if (opt) setTheme(opt.getAttribute('data-kylrx-theme'));
  });
  window.addEventListener('kylrx-theme-change', renderPickers);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderPickers);
  else renderPickers();

  window.KylrxTheme = {
    themes: THEMES.slice(),
    set: setTheme,
    current: currentTheme,
    mode: function () { return current(); },
    renderPickers: renderPickers
  };

  function current() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function paint() {
    var btn = document.getElementById('kylrxThemeToggle');
    if (!btn) return;
    var dark = current() === 'dark';
    btn.setAttribute('aria-pressed', String(dark));
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    btn.title = btn.getAttribute('aria-label');
    btn.textContent = dark ? '☾' : '☀';     // moon / sun
  }

  /*
   * The switch goes in the page's top bar when it has one, and floats otherwise, so
   * every page offers it without each needing its own markup.
   */
  function build() {
    if (document.getElementById('kylrxThemeToggle')) { paint(); return; }
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'kylrxThemeToggle';
    btn.style.cssText =
      'display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;' +
      'border-radius:10px;border:1px solid var(--k-border);background:var(--k-surface);' +
      'color:var(--k-text);font-size:16px;line-height:1;cursor:pointer;flex:none;';
    btn.addEventListener('click', function () { set(current() === 'dark' ? 'light' : 'dark'); });

    var bar = document.querySelector('.topbar .top-actions, .topbar-right, .header-actions, .top-nav-actions, .topbar');
    if (bar) {
      bar.appendChild(btn);
    } else {
      btn.style.position = 'fixed';
      btn.style.right = '16px';
      btn.style.bottom = '16px';
      btn.style.zIndex = '9999';
      btn.style.boxShadow = 'var(--k-shadow)';
      document.body.appendChild(btn);
    }
    paint();
  }

  /*
   * Chart.js draws in a canvas, which a stylesheet cannot reach, and nothing in the app
   * ever set its defaults - so axis labels used Chart.js's own grey, which is barely
   * legible on the dark theme. Its text and line defaults now follow the theme tokens,
   * and every live chart is redrawn when the theme changes.
   */
  function token(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function themeCharts() {
    var C = window.Chart;
    if (!C || !C.defaults) return;
    C.defaults.color = token('--k-muted') || C.defaults.color;
    C.defaults.borderColor = 'rgba(128, 128, 128, 0.18)';
    var live = C.instances ? Object.values(C.instances) : [];
    for (var i = 0; i < live.length; i++) {
      try { live[i].update('none'); } catch (_) {}
    }
  }
  window.addEventListener('kylrx-theme-change', themeCharts);

  /*
   * Accessibility the pages share, applied once the page is parsed:
   *  - a "Skip to main content" link, so keyboard users need not tab through the
   *    whole sidebar on every page;
   *  - the sidebar named as navigation;
   *  - icon-only buttons and links named from their title or icon, so a screen reader
   *    says "Delete" rather than "button".
   */
  var PORTAL_NAMES = { admin: 'Admin portal', manager: 'Manager portal', employee: 'Employee portal', hr: 'HR portal' };
  function enhance() {
    var main = document.querySelector('main, .main-content, [role="main"]');
    if (main) {
      if (!main.id) main.id = 'kylrxMain';
      if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
      if (!document.getElementById('kylrxSkipLink') && document.body) {
        var skip = document.createElement('a');
        skip.id = 'kylrxSkipLink';
        skip.className = 'kylrx-skip-link';
        skip.href = '#' + main.id;
        skip.textContent = 'Skip to main content';
        document.body.insertBefore(skip, document.body.firstChild);
      }
    }
    var side = document.querySelector('aside, .sidebar');
    if (side && !side.getAttribute('aria-label')) {
      side.setAttribute('aria-label', 'Main navigation');
      if (side.tagName && side.tagName.toLowerCase() !== 'nav' && !side.getAttribute('role')) side.setAttribute('role', 'navigation');
    }
    nameIconOnlyControls(document);
    var portal = document.documentElement.getAttribute('data-portal');
    if (side && side.querySelector && PORTAL_NAMES[portal] && !side.querySelector('.kylrx-portal-tag')) {
      var tag = document.createElement('div');
      tag.className = 'kylrx-portal-tag';
      tag.textContent = PORTAL_NAMES[portal];
      side.insertBefore(tag, side.firstChild);
    }
  }
  function nameIconOnlyControls(root) {
    var list = root.querySelectorAll ? root.querySelectorAll('button, a[href], [role="button"]') : [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) continue;
      if (String(el.textContent || '').trim()) continue;
      var icon = el.querySelector && el.querySelector('[data-lucide]');
      var label = el.getAttribute('title') ||
        (icon ? String(icon.getAttribute('data-lucide')).replace(/-/g, ' ') : '');
      if (label) el.setAttribute('aria-label', label.charAt(0).toUpperCase() + label.slice(1));
    }
  }
  window.KylrxA11y = { nameIconOnlyControls: nameIconOnlyControls, portalOf: portalOf };

  /*
   * The sidebar, made quicker to use on every page:
   *  - a "Find a page" box: typing filters the links, Enter opens the first match,
   *    Esc clears, and "/" jumps to it from anywhere on the page;
   *  - each section heading folds its links away (remembered per section); the
   *    section holding the current page always stays open;
   *  - the current page is scrolled into view, so a long menu shows where you are.
   * Works on the existing markup (.nav-menu > .nav-label + .nav-item), so no page
   * needs changing.
   */
  var FOLD_KEY = 'kylrx_nav_folded';
  // until someone folds or opens a section themselves, the two least-used groups start folded
  var FOLD_DEFAULT = { Workspace: true, Build: true };
  function readFolded() { try { var v = localStorage.getItem(FOLD_KEY); return v ? (JSON.parse(v) || {}) : Object.assign({}, FOLD_DEFAULT); } catch (_) { return Object.assign({}, FOLD_DEFAULT); } }
  function writeFolded(v) { try { localStorage.setItem(FOLD_KEY, JSON.stringify(v)); } catch (_) {} }

  function sections(menu) {
    var out = [], current = { label: null, items: [] };
    var kids = menu.children || [];
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      var cls = String(el.className || '');
      if (/\bnav-label\b/.test(cls)) { if (current.label || current.items.length) out.push(current); current = { label: el, items: [] }; }
      else if (/\bnav-item\b/.test(cls) || (el.querySelector && el.querySelector('.nav-link'))) current.items.push(el);
    }
    if (current.label || current.items.length) out.push(current);
    return out;
  }

  function enhanceNav() {
    var menu = document.querySelector('.sidebar .nav-menu, aside .nav-menu');
    if (!menu || menu.getAttribute('data-kylrx-nav')) return;
    var groups = sections(menu);
    var links = menu.querySelectorAll ? menu.querySelectorAll('.nav-link') : [];
    if (!links.length) return;
    menu.setAttribute('data-kylrx-nav', 'true');

    // fold / unfold
    var folded = readFolded();
    groups.forEach(function (g) {
      if (!g.label) return;
      var name = String(g.label.textContent || '').trim();
      var holdsActive = g.items.some(function (it) { return it.querySelector && it.querySelector('.nav-link.active'); });
      function apply(isFolded) {
        g.label.setAttribute('aria-expanded', String(!isFolded));
        g.items.forEach(function (it) { it.style.display = isFolded ? 'none' : ''; });
      }
      g.label.setAttribute('role', 'button');
      g.label.setAttribute('tabindex', '0');
      g.label.classList && g.label.classList.add('kylrx-nav-fold');
      apply(!!folded[name] && !holdsActive);
      function toggle() {
        var now = g.label.getAttribute('aria-expanded') === 'true';
        folded[name] = now;
        writeFolded(folded);
        apply(now);
      }
      g.label.addEventListener('click', toggle);
      g.label.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });

    // find a page (only worth it on a menu longer than a screenful)
    if (links.length >= 8 && document.createElement) {
      var box = document.createElement('input');
      box.type = 'search';
      box.id = 'kylrxNavFind';
      box.className = 'kylrx-nav-find';
      box.placeholder = 'Find a page   /';
      box.setAttribute('aria-label', 'Find a page in the menu');
      box.setAttribute('autocomplete', 'off');
      menu.insertBefore(box, menu.firstChild);
      function filter() {
        var q = String(box.value || '').trim().toLowerCase();
        groups.forEach(function (g) {
          var anyVisible = false;
          g.items.forEach(function (it) {
            var text = String(it.textContent || '').toLowerCase();
            var hit = !q || text.indexOf(q) !== -1;
            if (q) it.style.display = hit ? '' : 'none';
            if (hit) anyVisible = true;
          });
          if (!q) {
            // restore folding when the search is cleared
            var isFolded = g.label && g.label.getAttribute('aria-expanded') === 'false';
            g.items.forEach(function (it) { it.style.display = isFolded ? 'none' : ''; });
          }
          if (g.label && g.label.classList) g.label.classList.toggle('kylrx-nav-hidden', !!q && !anyVisible);
        });
      }
      box.addEventListener('input', filter);
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { box.value = ''; filter(); box.blur(); }
        if (e.key === 'Enter') {
          var first = null;
          for (var i = 0; i < links.length; i++) { var it = links[i].closest ? links[i].closest('.nav-item') || links[i] : links[i]; if (it.style.display !== 'none') { first = links[i]; break; } }
          if (first) { e.preventDefault(); first.click(); }
        }
      });
      document.addEventListener('keydown', function (e) {
        var t = e.target || {};
        var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable;
        if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); box.focus(); }
      });
    }

    // where am I
    var active = menu.querySelector('.nav-link.active');
    if (active && active.scrollIntoView) { try { active.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
  }

  function start() {
    build(); themeCharts();
    try { enhance(); } catch (err) { console.error('[Theme] accessibility pass failed:', err); }
    // The menu's search box and folding sections are added just after the first paint: done
    // before it they took ~18ms of every page load, and the menu is usable without them.
    var runNav = function () { try { enhanceNav(); } catch (err) { console.error('[Theme] menu enhancements failed:', err); } };
    if (typeof requestAnimationFrame === 'function' && typeof setTimeout === 'function') requestAnimationFrame(function () { setTimeout(runNav, 0); });
    else runNav();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  // Chart.js is often loaded late; catch it once the page has finished loading too.
  window.addEventListener('load', themeCharts);

  // one object: the system-theme API above plus get(); set() takes a theme id or 'dark'/'light'
  window.KylrxTheme = Object.assign(window.KylrxTheme || {}, { get: current, setMode: set });
})();
