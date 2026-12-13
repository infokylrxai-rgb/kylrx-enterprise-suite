/*
 * Guided tours: one on each portal's home page (employee, manager, HR, admin) and a short one on
 * every other page. The words and targets live in kylrx-tour-steps.js, loaded first.
 *
 * The first time someone opens a page it dims the page, lights up one real part of the screen at
 * a time and explains it in a small card with Back / Next / Skip tour. A "Tour" button in the
 * corner replays it whenever they like, and adding ?tour=1 to the address starts it too.
 *
 * Each person can switch all tours off: "Turn off all tours" on the first card, or the switch on
 * the Settings pages (kylrx-tour-settings.js). While off, no tour starts by itself and the Tour
 * button is hidden. (An older "page-tours" mark from before the switch still hides page tours.)
 *
 * Whether a person has finished (or skipped) a tour is saved on the server
 * (/api/tours), because signing out clears the browser's storage: a browser-only mark would bring
 * the tour back after every sign-in. If the server cannot be asked, the tour does not start by
 * itself (better silent than nagging); the Tour button still works.
 *
 * Text is built with textContent only. A step's text may mark words as **bold**.
 */
(function () {
  'use strict';

  const PORTAL_BY_PAGE = {
    'employee-dashboard.html': 'employee',
    'manager-dashboard.html': 'manager',
    'hrms-dashboard.html': 'hr',
    'admin-dashboard.html': 'admin'
  };
  const page = (location.pathname.split('/').pop() || '').toLowerCase();
  const TOURS = window.KYLRX_TOURS || { HOME: {}, PAGES: {} };
  const PORTAL = PORTAL_BY_PAGE[page];
  const ALL_STEPS = PORTAL ? TOURS.HOME[PORTAL] : TOURS.PAGES[page];
  if (!ALL_STEPS || !ALL_STEPS.length) return;
  // The id the server remembers: the portal for a home tour, the page name for a page tour
  const KEY = PORTAL || page.replace(/\.html$/, '');
  const PAGES_OFF = 'page-tours';

  // ---- Server: has this person finished this portal's tour?
  async function authHeader() {
    let token = null;
    try { token = localStorage.getItem('hr_access_token'); } catch (_) {}
    if (!token) {
      try {
        const { auth } = await import('./firebase-config.js');
        if (auth && auth.currentUser) token = await auth.currentUser.getIdToken();
      } catch (_) {}
    }
    return token ? { Authorization: 'Bearer ' + token } : null;
  }
  // { enabled, seen } from the server, or null when it cannot be asked (then: Tour button, no auto-start)
  async function tourStatus() {
    const headers = await authHeader();
    if (!headers) return null;
    try {
      const res = await fetch('/api/tours', { headers });
      if (!res.ok) return null;
      const body = await res.json();
      return { enabled: !(body && body.enabled === false), seen: (body && body.seen) || {} };
    } catch (_) { return null; }
  }
  const alreadySeen = (st) => !st || !!(st.seen[KEY] || (!PORTAL && st.seen[PAGES_OFF]));
  async function switchOff() {
    const headers = await authHeader();
    if (!headers) return;
    try {
      await fetch('/api/tours/settings', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify({ enabled: false }) });
    } catch (_) { /* nothing to undo */ }
  }
  async function remember(status, key) {
    const headers = await authHeader();
    if (!headers) return;
    try {
      await fetch('/api/tours/' + (key || KEY), { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify({ status }) });
    } catch (_) { /* the tour simply shows again next time */ }
  }

  // ---- Drawing
  const css = `
  .ktour-shade{position:fixed;inset:0;z-index:2147483000;background:rgba(10,12,16,.55)}
  .ktour-spot{position:fixed;z-index:2147483001;border-radius:10px;box-shadow:0 0 0 9999px rgba(10,12,16,.55),0 0 0 3px var(--k-accent,#2563EB);pointer-events:none;transition:all .25s ease}
  .ktour-card{position:fixed;z-index:2147483002;width:min(360px,calc(100vw - 24px));background:var(--k-surface,#fff);color:var(--k-text,#111);border:1px solid var(--k-border,#ddd);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.28);padding:18px 18px 14px;font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;transition:top .25s ease,left .25s ease}
  .ktour-card:focus{outline:none}
  .ktour-count{font-size:12px;color:var(--k-muted,#666);margin-bottom:4px}
  .ktour-bar{height:4px;border-radius:4px;background:var(--k-border,#e5e5e5);margin:0 0 12px;overflow:hidden}
  .ktour-bar>i{display:block;height:100%;background:var(--k-accent,#2563EB);transition:width .25s ease}
  .ktour-title{font-size:17px;font-weight:700;margin:0 0 8px;color:var(--k-text,#111)}
  .ktour-card p{margin:0 0 8px;color:var(--k-text-2,#333)}
  .ktour-card strong{color:var(--k-text,#111)}
  .ktour-todo{margin:4px 0 8px;padding:0;list-style:none;counter-reset:k}
  .ktour-todo li{counter-increment:k;display:flex;gap:8px;align-items:baseline;margin:6px 0}
  .ktour-todo li::before{content:counter(k);flex:0 0 22px;height:22px;border-radius:50%;background:var(--k-accent,#2563EB);color:var(--k-on-accent,#fff);font-size:12px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
  .ktour-todo a{color:var(--k-accent-text,#1D4ED8);font-weight:600}
  .ktour-row{display:flex;align-items:center;gap:8px;margin-top:12px}
  .ktour-off{display:block;margin:10px 0 0;font-size:12px}
  .ktour-skip{margin-right:auto;background:none;border:0;color:var(--k-muted,#666);cursor:pointer;padding:6px 2px;font:inherit;font-size:13px;text-decoration:underline}
  .ktour-btn{border:1px solid var(--k-border,#ccc);background:var(--k-surface,#fff);color:var(--k-text,#111);border-radius:9px;padding:7px 14px;font:inherit;font-weight:600;cursor:pointer}
  .ktour-btn.primary{background:var(--k-accent,#2563EB);border-color:var(--k-accent,#2563EB);color:var(--k-on-accent,#fff)}
  .ktour-btn:focus-visible,.ktour-skip:focus-visible,.ktour-launch:focus-visible{box-shadow:var(--k-focus,0 0 0 3px #93C5FD);outline:none}
  .ktour-launch{position:fixed;right:76px;bottom:18px;z-index:2147482000;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--k-border,#ddd);background:var(--k-surface,#fff);color:var(--k-text,#111);border-radius:999px;padding:8px 14px;font:600 13px Inter,system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.12);cursor:pointer}
  .ktour-launch b{display:inline-flex;width:18px;height:18px;border-radius:50%;background:var(--k-accent,#2563EB);color:var(--k-on-accent,#fff);align-items:center;justify-content:center;font-size:12px}
  .ktour-offnote{font-size:12px;color:var(--k-muted,#666);text-align:center;margin-top:2px}
  @media (max-width: 700px){.ktour-launch{right:12px;bottom:84px}}
  @media (prefers-reduced-motion: reduce){.ktour-spot,.ktour-card,.ktour-bar>i{transition:none}}
  @media print{.ktour-launch,.ktour-shade,.ktour-spot,.ktour-card{display:none!important}}`;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  // "Click **Next** now" -> text, <strong>Next</strong>, text
  function rich(tag, text) {
    const n = el(tag);
    String(text).split('**').forEach((part, i) => { if (part) n.appendChild(i % 2 ? el('strong', null, part) : document.createTextNode(part)); });
    return n;
  }
  function visible(node) {
    if (!node || !node.getBoundingClientRect) return false;
    const r = node.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(node);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  }
  function find(sels) {
    for (const s of sels || []) {
      let list = [];
      try { list = document.querySelectorAll(s); } catch (_) { continue; }
      for (const n of list) if (visible(n)) return n;
    }
    return null;
  }
  // A menu link inside a folded menu section (kylrx-theme-init.js folds them): open that section
  function reveal(sels) {
    for (const s of sels || []) {
      let n = null;
      try { n = document.querySelector(s); } catch (_) {}
      if (!n || visible(n)) continue;
      const item = n.closest('.nav-item') || n;
      let label = item.previousElementSibling;
      while (label && !/\bnav-label\b/.test(label.className || '')) label = label.previousElementSibling;
      if (label && label.getAttribute('aria-expanded') === 'false') { label.click(); return; }
    }
  }

  let state = null;

  function close(status) {
    if (!state) return;
    const { shade, spot, card, onKey, onMove, opener } = state;
    shade.remove(); spot.remove(); card.remove();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onMove);
    window.removeEventListener('scroll', onMove, true);
    state = null;
    if (status) remember(status);
    if (opener && document.contains(opener)) opener.focus();
  }

  function place() {
    if (!state) return;
    const { spot, card, target } = state;
    const vw = window.innerWidth, vh = window.innerHeight, gap = 14, pad = 6;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    if (!target) {
      spot.style.display = 'none';
      state.shade.style.display = 'block';
      card.style.left = Math.max(12, (vw - cw) / 2) + 'px';
      card.style.top = Math.max(12, (vh - ch) / 2) + 'px';
      return;
    }
    state.shade.style.display = 'none';           // the spotlight's own shadow darkens the rest
    const r = target.getBoundingClientRect();
    // A very tall target (the whole menu) is lit only where it is on screen
    const top = Math.max(r.top, 4), bottom = Math.min(r.bottom, vh - 4);
    spot.style.display = 'block';
    spot.style.left = (r.left - pad) + 'px';
    spot.style.top = (top - pad) + 'px';
    spot.style.width = (r.width + pad * 2) + 'px';
    spot.style.height = (bottom - top + pad * 2) + 'px';
    let x, y;
    if (r.right + gap + cw <= vw - 8) { x = r.right + gap; y = top; }                 // right of it
    else if (bottom + gap + ch <= vh - 8) { x = r.left; y = bottom + gap; }           // below
    else if (top - gap - ch >= 8) { x = r.left; y = top - gap - ch; }                 // above
    else if (r.left - gap - cw >= 8) { x = r.left - gap - cw; y = top; }              // left
    else if (!state.nudged && r.height + gap + ch < vh - 24) {
      // No room beside, above or below (a wide box in the middle of the screen): scroll it up
      // once so the card fits under it; the scroll calls place() again
      state.nudged = true;
      scrollBox(target, r.top - 16);
      x = r.left; y = bottom + gap;
    }
    else { x = (vw - cw) / 2; y = vh - ch - 12; }                                     // bottom of the screen
    card.style.left = Math.min(Math.max(12, x), vw - cw - 12) + 'px';
    card.style.top = Math.min(Math.max(12, y), vh - ch - 12) + 'px';
  }

  // Scroll whatever holds the target (the window or a scrolling panel) by dy pixels
  function scrollBox(target, dy) {
    let box = target.parentElement;
    while (box && box !== document.body) {
      const o = getComputedStyle(box).overflowY;
      if ((o === 'auto' || o === 'scroll') && box.scrollHeight > box.clientHeight) { box.scrollBy({ top: dy, behavior: 'auto' }); return; }
      box = box.parentElement;
    }
    window.scrollBy({ top: dy, behavior: 'auto' });
  }

  function show(i) {
    const steps = state && state.steps;
    if (!steps) return;
    if (!state || i < 0 || i >= steps.length) return;
    state.i = i;
    state.nudged = false;
    const step = steps[i];
    reveal(step.sel);
    const target = step.sel ? find(step.sel) : null;
    state.target = target;
    if (target && target.scrollIntoView) {
      const r = target.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) target.scrollIntoView({ block: r.height > window.innerHeight * 0.8 ? 'start' : 'center' });
    }

    const card = state.card;
    card.textContent = '';
    card.appendChild(el('div', 'ktour-count', 'Step ' + (i + 1) + ' of ' + steps.length));
    const bar = el('div', 'ktour-bar'); const fill = el('i'); fill.style.width = Math.round(((i + 1) / steps.length) * 100) + '%'; bar.appendChild(fill); card.appendChild(bar);
    const h = el('h2', 'ktour-title', step.title); h.id = 'ktour-title'; card.appendChild(h);
    (step.body || []).forEach((t) => card.appendChild(rich('p', t)));
    if (step.menu && !target) card.appendChild(rich('p', 'You can find this in the menu on the left. On a small screen, open the menu first.'));
    if (step.todo) {
      const ol = el('ol', 'ktour-todo');
      step.todo.forEach(([text, href]) => {
        const li = el('li');
        if (href) { const a = el('a', null, text); a.href = href; a.addEventListener('click', () => close('done')); li.appendChild(a); }
        else li.appendChild(document.createTextNode(text));
        ol.appendChild(li);
      });
      card.appendChild(ol);
    }
    const last = step.done || i === steps.length - 1;
    const row = el('div', 'ktour-row');
    const skip = el('button', 'ktour-skip', last ? 'Close' : 'Skip tour'); skip.type = 'button';
    skip.addEventListener('click', () => close(last ? 'done' : 'skipped'));
    row.appendChild(skip);
    if (i > 0) { const back = el('button', 'ktour-btn', 'Back'); back.type = 'button'; back.addEventListener('click', () => show(i - 1)); row.appendChild(back); }
    const next = el('button', 'ktour-btn primary', last ? 'Finish' : (i === 0 && PORTAL ? 'Start' : 'Next')); next.type = 'button';
    next.addEventListener('click', () => (last ? close('done') : show(i + 1)));
    row.appendChild(next);
    card.appendChild(row);
    if (i === 0) {
      const off = el('button', 'ktour-skip ktour-off', 'Turn off all tours'); off.type = 'button';
      off.title = 'Turn them back on any time in Settings, or on the Change password page';
      off.addEventListener('click', () => { switchOff(); close('skipped'); setEnabled(false); });
      card.appendChild(off);
      card.appendChild(el('div', 'ktour-offnote', 'You can turn them back on any time in Settings, or on the Change password page.'));
    }

    place();
    requestAnimationFrame(place);
    next.focus({ preventScroll: true });
  }

  function start(opener) {
    if (state) return;
    if (!document.getElementById('ktour-style')) { const s = el('style'); s.id = 'ktour-style'; s.textContent = css; document.head.appendChild(s); }
    const shade = el('div', 'ktour-shade');
    const spot = el('div', 'ktour-spot');
    const card = el('div', 'ktour-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'ktour-title');
    card.tabIndex = -1;
    shade.addEventListener('click', (e) => e.stopPropagation());
    const onKey = (e) => {
      if (!state) return;
      const isLast = state.steps[state.i].done || state.i === state.steps.length - 1;
      if (e.key === 'Escape') { e.preventDefault(); close(isLast ? 'done' : 'skipped'); }
      else if (e.key === 'ArrowRight' && !isLast) { e.preventDefault(); show(state.i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); show(state.i - 1); }
      else if (e.key === 'Tab') {                      // keep the keyboard inside the card
        const f = card.querySelectorAll('button, a[href]');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    const onMove = () => place();
    document.body.append(shade, spot, card);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    // A step for something that appears only sometimes (a row button, a filled list) is left out
    // when it is not on screen, so the count "Step 2 of 5" stays true
    const steps = ALL_STEPS.filter((s) => { if (!s.optional) return true; reveal(s.sel); return !!find(s.sel); });
    state = { shade, spot, card, onKey, onMove, opener: opener || null, i: 0, target: null, steps };
    show(0);
  }

  function addLauncher() {
    if (document.querySelector('.ktour-launch')) return;
    if (!document.getElementById('ktour-style')) { const s = el('style'); s.id = 'ktour-style'; s.textContent = css; document.head.appendChild(s); }
    const b = el('button', 'ktour-launch');
    b.type = 'button';
    b.title = 'Show me around this page';
    b.setAttribute('aria-label', 'Start the guided tour of this page');
    b.append(el('b', null, '?'), document.createTextNode('Tour'));
    b.addEventListener('click', () => start(b));
    document.body.appendChild(b);
  }

  // Another first-visit popup (the employee welcome document) goes first
  function popupOpen() {
    const m = document.getElementById('onboardingModal');
    return !!(m && getComputedStyle(m).display !== 'none');
  }
  function whenQuiet(fn) {
    let waited = 0;
    const t = setInterval(() => {
      waited += 500;
      if (!popupOpen() || waited > 10 * 60 * 1000) { clearInterval(t); if (!popupOpen()) fn(); }
    }, 500);
  }

  // Some parts are drawn only after the page has asked the server (the password form waits for the
  // sign-in check): wait, up to 8 seconds, until the first step's target is on screen
  function whenDrawn(fn) {
    const first = ALL_STEPS.find((s) => s.sel && !s.optional);
    if (!first) return fn();
    let waited = 0;
    const t = setInterval(() => {
      waited += 250;
      if (find(first.sel) || waited >= 8000) { clearInterval(t); fn(); }
    }, 250);
  }

  // The Settings switch on this same page shows or hides the Tour button straight away
  function setEnabled(on) {
    const b = document.querySelector('.ktour-launch');
    if (on) addLauncher(); else if (b) b.remove();
  }

  async function boot() {
    const forced = /[?&]tour=1\b/.test(location.search);
    const [st] = await Promise.all([tourStatus(), new Promise((r) => setTimeout(r, 1800))]); // let the page draw first
    if (st && !st.enabled) {                          // switched off: no button, no tour (unless asked for in the address)
      if (forced) whenQuiet(() => whenDrawn(() => start()));
      return;
    }
    addLauncher();
    if (forced) return whenQuiet(() => whenDrawn(() => start()));
    if (alreadySeen(st)) return;
    whenQuiet(() => whenDrawn(() => start()));
  }

  window.KylrxTour = { start: () => start(), setEnabled, steps: ALL_STEPS, portal: PORTAL || null, key: KEY };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
