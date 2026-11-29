/**
 * Presses the buttons on a page the way a person would and reports what goes wrong:
 *
 *  STUCK   a popup (dialog, drawer, side panel) that does not close when its X is pressed,
 *          or that has no X at all
 *  NO-ESC  a popup that does not close on Escape
 *  SLOW    a click that keeps the page from painting its next frame for more than SLOW_MS
 *          (200) - the lag a person feels (measured in the page, like the browser's INP)
 *  ERROR   a script error on load or caused by pressing a button
 *  BLOCKER an invisible layer left over the page that swallows every click
 *
 *   node tools/ui-sweep.js admin-dashboard.html [more pages...]     (or ALL=1 for every page)
 *
 * Pages run on tools/page-harness.js: a signed-in super admin, no live backend. Buttons whose
 * text says they would delete, send, sign out and so on are skipped, as are links that leave
 * the page; a button that navigates anyway is noted and the page reloaded.
 */
const fs = require('fs');
const puppeteer = require('puppeteer');
const { ROOT, ORIGIN, prepareTab } = require('./page-harness');

const SLOW_MS = Number(process.env.SLOW_MS || 200);
const MAX_BUTTONS = Number(process.env.MAX_BUTTONS || 80);
// kylrx-theme-init.js lets a page's own Escape handling and closing animation finish first
const ESC_WAIT = Number(process.env.ESC_WAIT || 1500);
const SKIP_TEXT = /delete|remove|purge|terminate|deactivate|log ?out|sign ?out|reset all|wipe|revoke|reject|discard|archive|disable|clear all|run payroll|disburse|pay now|approve all|dispatch|send|submit|confirm|theme|dark mode|light mode/i;

const pages = process.env.ALL
  ? fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && !/^(demo|index|login|signup|.*-login|offline|404)\.html$/.test(f))
  : process.argv.slice(2);

// --- in the page ---------------------------------------------------------------------------

// Everything that looks like a popup and is showing now (outermost only)
function visiblePopups() {
  const sel = '.modal-overlay, .modal, [role="dialog"], [aria-modal="true"], dialog, .drawer, [class*="drawer"], [class*="slide-over"], [class*="slideover"], .config-sidebar, [class*="modal"], [class*="popup"], [class*="side-panel"], [class*="offcanvas"]';
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 80) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) < 0.05) return false;
    }
    const c = getComputedStyle(el);
    return c.position === 'fixed' || c.position === 'absolute' || el.tagName === 'DIALOG';
  };
  // plus any large fixed layer, whatever it is called (drawers and sheets use many names)
  const fixedLayers = [...document.body.querySelectorAll('*')].filter(el => {
    if (el.matches(sel) || getComputedStyle(el).position !== 'fixed') return false;
    const r = el.getBoundingClientRect();
    return r.width * r.height > 60000 && r.height > 150;
  });
  const all = [...document.querySelectorAll(sel), ...fixedLayers].filter(shown);
  return all.filter(el => !all.some(o => o !== el && o.contains(el)));
}
const IN_PAGE = `window.__visiblePopups = ${visiblePopups};
window.__markPopups = () => { document.querySelectorAll('[data-sweep-pre]').forEach(p => p.removeAttribute('data-sweep-pre')); window.__visiblePopups().forEach(p => p.setAttribute('data-sweep-pre', '')); };
window.__newPopups = () => window.__visiblePopups().filter(p => !p.hasAttribute('data-sweep-pre'));
document.addEventListener('click', () => { const t0 = performance.now(); window.__paintAfterClick = null; requestAnimationFrame(() => setTimeout(() => { window.__paintAfterClick = Math.round(performance.now() - t0); }, 0)); }, true);
window.__invisibleBlocker = () => {
  for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.3], [0.7, 0.7], [0.5, 0.2]]) {
    const el = document.elementFromPoint(innerWidth * fx, innerHeight * fy);
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (c.position === 'fixed' && Number(c.opacity) < 0.05 && c.pointerEvents !== 'none') return n.id || String(n.className).slice(0, 60) || n.tagName;
    }
  }
  return null;
};`;

// Numbers the candidate buttons on the page and returns them
function numberButtons(skipSrc, max) {
  const skip = new RegExp(skipSrc, 'i');
  const isPointer = (el) => el && el.nodeType === 1 && getComputedStyle(el).cursor === 'pointer';
  // buttons, plus anything that shows a pointer cursor (handlers are often attached in script)
  const els = [...document.body.querySelectorAll('*')].filter(el =>
    el.matches('button, [role="button"], [onclick], a[href="#"], a[href^="javascript"], .btn') ||
    (isPointer(el) && !isPointer(el.parentElement) && !/^(svg|path|i|img|input|label|select|option|textarea|a)$/i.test(el.tagName)));
  const out = [];
  // keyed by what the button is (id, else its text and which occurrence), not its position,
  // so the keys still match after the page is reloaded and has rendered in another order
  const seen = new Map();
  const keyOf = (el, text) => {
    const base = el.id ? '#' + el.id : (text || el.title || String(el.className)).slice(0, 60);
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    let h = 0; const s = base + '|' + n;
    for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0;
    return 'k' + (h >>> 0).toString(36);
  };
  els.forEach((el) => {
    const r = el.getBoundingClientRect();
    const c = getComputedStyle(el);
    if (r.width < 8 || r.height < 8 || c.visibility === 'hidden' || c.display === 'none' || el.disabled) return;
    if (el.closest('.modal-overlay, [role="dialog"], dialog, .config-sidebar, [class*="drawer"]')) return;   // tested from their opener
    if (el.closest('nav, .sidebar, aside')) return;                                                          // navigation leaves the page
    const text = (el.innerText || el.getAttribute('aria-label') || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    if (skip.test(text) || skip.test(el.id || '') || skip.test(el.title || '')) return;
    if (el.tagName === 'A' && el.getAttribute('href') && !/^(#|javascript)/.test(el.getAttribute('href'))) return;
    const key = keyOf(el, text);
    el.setAttribute('data-sweep', key);
    out.push({ key, text: text || el.id || el.title || String(el.className).slice(0, 40) });
  });
  return out.slice(0, max);
}

// Presses the X of the newest popup; says whether it closed
async function pressX() {
  const p = window.__newPopups().pop();
  if (!p) return { result: 'gone' };
  const title = p.querySelector('h1, h2, h3, h4, .modal-title, [class*="title"]');
  const name = String((title && title.textContent) || p.id || p.className).trim().replace(/\s+/g, ' ').slice(0, 60);
  const cands = [...p.querySelectorAll('button, [role="button"], [onclick], span, div, i, a, svg')].filter(el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || r.width > 80 || r.height > 80) return false;
    const t = (el.textContent || '').trim();
    const a = ((el.getAttribute('aria-label') || '') + ' ' + (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : (el.className.baseVal || ''))).toLowerCase();
    return /close|dismiss/.test(a) || t === '×' || t === '✕' || t === 'X' ||
      el.matches('[data-lucide="x"], svg.lucide-x, .fa-xmark, .fa-times') ||
      !!el.querySelector(':scope > [data-lucide="x"], :scope > svg.lucide-x, :scope > .fa-xmark, :scope > .fa-times');
  });
  const x = cands.sort((m, n) => m.getBoundingClientRect().top - n.getBoundingClientRect().top)[0];
  if (!x) return { result: 'no-x', label: name };
  const target = x.closest('button, [role="button"], [onclick], a') || x;
  target.click();
  await new Promise(r => setTimeout(r, 700));
  return { result: window.__newPopups().includes(p) ? 'stuck' : 'closed', label: name, x: target.outerHTML.slice(0, 120) };
}

// --- driver --------------------------------------------------------------------------------

async function sweepPage(browser, page) {
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1440, height: 900 });
  const { pageErrors } = await prepareTab(tab, { theme: process.env.THEME || 'dark' });
  const report = { page, slow: [], stuck: [], noEsc: [], errors: [], navigated: [], blockers: [], opened: 0, pressed: 0 };
  const load = async () => {
    await tab.goto(`${ORIGIN}/${page}`, { waitUntil: 'load', timeout: 30000 });
    await new Promise(r => setTimeout(r, 2500));
    await tab.evaluate(IN_PAGE);
    return tab.evaluate(numberButtons, SKIP_TEXT.source, MAX_BUTTONS);
  };
  let buttons;
  try { buttons = await load(); } catch (e) { report.errors.push('page did not load: ' + e.message); await tab.close(); return report; }
  if (pageErrors.length) report.errors.push(...pageErrors.map(e => 'on load: ' + e));
  const newCount = () => tab.evaluate('window.__newPopups().length').catch(() => -1);
  const sel = (b) => `[data-sweep="${b.key}"]`;

  for (const b of buttons) {
    if (process.env.ONLY && !new RegExp(process.env.ONLY, 'i').test(b.text)) continue;   // ONLY=<regex>: just these buttons
    const url = tab.url();
    if (!(await tab.$(sel(b)))) continue;
    await tab.evaluate('window.__markPopups()').catch(() => {});
    const errsBefore = pageErrors.length;
    report.pressed++;
    let t0;
    try {
      await tab.$eval(sel(b), el => el.scrollIntoView({ block: 'center' }));
      t0 = Date.now();
      await tab.click(sel(b));
    } catch (_) { continue; }
    let ms = 0;
    while (Date.now() - t0 < 3000) {                 // up to 3s for a popup to show
      const n = await newCount();
      if (n < 0) break;
      if (n > 0) { ms = Date.now() - t0; break; }
      await new Promise(r => setTimeout(r, 30));
    }
    if (process.env.VERBOSE) console.log(`   ${page} pressed "${b.text}": ${tab.url() !== url ? 'left for ' + tab.url() : ms ? 'popup in ' + ms + 'ms' : 'no popup'}`);
    if (tab.url() !== url) { report.navigated.push(b.text); await load(); continue; }
    const paint = await tab.evaluate('window.__paintAfterClick').catch(() => null);
    if (paint > SLOW_MS) report.slow.push(`"${b.text}" ${paint}ms before the page could paint`);
    await new Promise(r => setTimeout(r, ms ? 0 : 300));
    const blocker = ms ? null : await tab.evaluate('window.__invisibleBlocker()').catch(() => null);
    if (blocker) { report.blockers.push(`"${b.text}" leaves an invisible layer (${blocker}) over the page; nothing else can be clicked`); await load(); continue; }
    if (pageErrors.length > errsBefore) report.errors.push(`"${b.text}": ` + pageErrors.slice(errsBefore).join(' | ').slice(0, 300));
    if (!ms) continue;
    report.opened++;
    await new Promise(r => setTimeout(r, 350));     // let opening animations settle

    const closed = await tab.evaluate(pressX).catch(e => ({ result: 'error', label: e.message }));
    if (closed.result === 'stuck') report.stuck.push(`"${b.text}" opens "${closed.label}" - X does not close it: ${closed.x}`);
    if (closed.result !== 'closed') {
      // still open: does Escape close it? then start clean either way
      await tab.keyboard.press('Escape'); await new Promise(r => setTimeout(r, ESC_WAIT));
      const escClosed = (await newCount()) === 0;
      if (!escClosed) report.noEsc.push(`"${b.text}"`);
      // no X is fine for a message with its own OK/Cancel that Escape also closes; not for a popup nothing closes
      if (closed.result === 'no-x' && !escClosed) report.stuck.push(`"${b.text}" opens "${closed.label}" - no X, and Escape does not close it`);
      await load();
      continue;
    }
    // closed by X: did it leave an invisible layer behind?
    const leftover = await tab.evaluate('window.__invisibleBlocker()').catch(() => null);
    if (leftover) { report.blockers.push(`closing "${closed.label}" leaves an invisible layer (${leftover}) over the page`); await load(); continue; }
    // closed by X: open it again and check Escape too
    try {
      await tab.evaluate('window.__markPopups()');
      await tab.click(sel(b)); await new Promise(r => setTimeout(r, 700));
      if ((await newCount()) > 0) {
        await tab.keyboard.press('Escape'); await new Promise(r => setTimeout(r, ESC_WAIT));
        if ((await newCount()) > 0) { report.noEsc.push(`"${b.text}"`); await load(); }
      }
    } catch (_) { await load(); }
  }
  await tab.close();
  return report;
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const results = [];
  const queue = pages.slice();
  const workers = Array.from({ length: Number(process.env.WORKERS || 4) }, async () => {
    while (queue.length) {
      const p = queue.shift();
      const r = await sweepPage(browser, p).catch(e => ({ page: p, errors: ['sweep failed: ' + e.message], slow: [], stuck: [], noEsc: [], navigated: [], blockers: [], opened: 0, pressed: 0 }));
      results.push(r);
      const bad = r.stuck.length + r.slow.length + r.errors.length + r.noEsc.length + r.blockers.length;
      console.log(`${bad ? '✖' : '✔'} ${p}: ${r.pressed} pressed, ${r.opened} popups`);
      for (const s of r.blockers) console.log('   BLOCKER ' + s);
      for (const s of r.stuck) console.log('   STUCK  ' + s);
      for (const s of r.noEsc) console.log('   NO-ESC ' + s);
      for (const s of r.slow) console.log('   SLOW   ' + s);
      for (const s of r.errors) console.log('   ERROR  ' + s.slice(0, 300));
    }
  });
  await Promise.all(workers);
  await browser.close();
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
  process.exit(results.some(r => r.stuck.length || r.errors.length || r.blockers.length) ? 1 : 0);
})();
