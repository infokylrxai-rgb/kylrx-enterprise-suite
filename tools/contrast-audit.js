/**
 * Renders a page in headless Chrome in a chosen theme and measures the contrast of
 * every visible piece of text against the background actually behind it.
 *
 *   node tools/contrast-audit.js admin-document-templates.html [dark|light]
 *
 * The page is served from disk. Firebase is stubbed as a signed-in admin, and /api/
 * calls are answered from fixtures, so the page renders its real content without a
 * live backend. Prints each text that falls below WCAG AA (4.5:1, or 3:1 for large
 * text) and exits non-zero if any does.
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '..');
const page = process.argv[2] || 'admin-document-templates.html';
const theme = process.argv[3] || 'dark';
const ORIGIN = 'http://kylrx.test';

// The page's Content-Security-Policy, read from server.js so the audit sees what production sends.
function serverCsp() {
  const src = fs.readFileSync(process.env.CSP_FROM || path.join(ROOT, 'server.js'), 'utf8');
  const block = src.slice(src.indexOf('directives: {'), src.indexOf('}', src.indexOf('directives: {')));
  const parts = [];
  for (const m of block.matchAll(/"([a-z-]+)":\s*\[([^\]]*)\]/g)) {
    const values = [...m[2].matchAll(/"([^"]*)"/g)].map(v => v[1]);
    parts.push(m[1] + ' ' + values.join(' '));
  }
  return parts.join('; ');
}
const CDN = /^(cdnjs.cloudflare.com|cdn.jsdelivr.net|fonts.googleapis.com|fonts.gstatic.com)$/;

// Saved from the template engine, so this tool never initialises Firebase.
function templatesFixture() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'document-templates.json'), 'utf8'));
}

const FIREBASE_STUB = `
const user = { uid: 'u1', email: 'admin@example.com', getIdToken: async () => 't', getIdTokenResult: async () => ({ claims: { orgId: 'org_a', role: 'super_admin' } }) };
export const auth = { currentUser: user, onAuthStateChanged: (cb) => { cb(user); return () => {}; } };
export const db = {};
window.auth = auth; window.db = db;   // as the real firebase-config.js does
export const tenantReady = Promise.resolve('org_a');
export const getActiveOrgId = () => 'org_a';
window.getActiveOrgId = getActiveOrgId;   // as the real firebase-config.js does
// A small in-memory database: writes are kept and read back, and the one write the
// security rules forbid to browsers (counters) is refused, as production refuses it.
const store = new Map();
const writes = (window.__kylrxWrites = window.__kylrxWrites || JSON.parse(sessionStorage.getItem('__kylrxWrites') || '[]'));   // every write, for replaying against the real rules (WRITES_OUT)
const log = (op, path, data) => { writes.push({ op, path, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) }); try { sessionStorage.setItem('__kylrxWrites', JSON.stringify(writes)); } catch (_) {} };
const parentOf = (p) => p.split('/').slice(0, -1).join('/');
const docSnap = (path) => ({ id: path.split('/').pop(), ref: { path }, exists: () => store.has(path), data: () => store.get(path), get: (k) => (store.get(path) || {})[k] });
const querySnap = (col) => { const docs = [...store.keys()].filter(p => parentOf(p) === col).map(docSnap); return { empty: !docs.length, docs, size: docs.length, forEach: (fn) => docs.forEach(fn), docChanges: () => [] }; };
const refuse = (path) => { if (/\\/counters\\//.test(path)) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; } };
export const collection = (_db, ...p) => ({ path: p.join('/'), type: 'collection' });
export const doc = (_db, ...p) => ({ path: p.join('/'), id: p[p.length - 1], type: 'document' });
export const whereMyOrg = () => ({}); export const query = (x) => x; export const where = () => ({}); export const orderBy = () => ({}); export const limit = () => ({});
export const getDocs = async (ref) => querySnap(ref && ref.path);
export const getDoc = async (ref) => docSnap(ref && ref.path);
export const onSnapshot = (t, next) => { setTimeout(() => next(t && t.type === 'document' ? docSnap(t.path) : querySnap(t && t.path))); return () => {}; };
export const setDoc = async (ref, data, opts) => { log(opts && opts.merge ? 'merge' : 'set', ref.path, data); refuse(ref.path); store.set(ref.path, opts && opts.merge ? { ...(store.get(ref.path) || {}), ...data } : data); };
export const addDoc = async (ref, data) => { const id = 'id' + store.size; log('set', ref.path + '/' + id, data); store.set(ref.path + '/' + id, data); return { id }; };
export const updateDoc = async (ref, data) => { log('update', ref.path, data); refuse(ref.path); store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); };
export const deleteDoc = async (ref) => { log('delete', ref.path); store.delete(ref.path); };
export const serverTimestamp = () => null; export const arrayUnion = (...a) => a; export const arrayRemove = (...a) => a;
export const registerListener = () => {}; export const runTransaction = async () => {}; export const writeBatch = () => { const ops = []; const b = { set(r, d, o) { ops.push(() => setDoc(r, d, o)); return b; }, update(r, d) { ops.push(() => updateDoc(r, d)); return b; }, delete(r) { ops.push(() => deleteDoc(r)); return b; }, commit: async () => { for (const op of ops) await op(); } }; return b; };
export default {};
`;
// The write log so far; the longest one seen is kept, since a save that leaves the page can be
// read mid-navigation (it throws) or from a page that has not logged anything yet.
let writesSeen = 0;
async function saveWrites(tab) {
  try {
    const w = await tab.evaluate(() => window.__kylrxWrites || JSON.parse(sessionStorage.getItem('__kylrxWrites') || '[]'));
    if (w.length >= writesSeen) { writesSeen = w.length; fs.writeFileSync(process.env.WRITES_OUT, JSON.stringify(w, null, 1)); }
  } catch (_) {}
}
const AUTH_STUB =`export function onAuthStateChanged(a, cb) { cb(a && a.currentUser); return () => {}; } export function signOut() { return Promise.resolve(); } export function getAuth() { return {}; }`;

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1366, height: 900 });
  await tab.evaluateOnNewDocument((t) => { try {
    localStorage.setItem('kylrx_theme', t);
    // what a signed-in admin's session holds; some pages check these before anything else
    localStorage.setItem('hr_logged_in', 'true'); localStorage.setItem('userRole', 'super_admin'); localStorage.setItem('orgId', 'org_a');
  } catch (_) {} }, theme);
  const pageErrors = [];
  tab.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  tab.on('console', (m) => { if (m.type() === 'error' || process.env.ALL_CONSOLE) pageErrors.push('console(' + m.type() + '): ' + m.text()); });
  const templates = templatesFixture();
  await tab.setRequestInterception(true);
  tab.on('request', (req) => {
    const url = new URL(req.url());
    if (/firebase-auth\.js$/.test(url.pathname)) return req.respond({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: AUTH_STUB });
    if (CDN.test(url.hostname)) return req.continue();                              // icon and web fonts, as in production
    if (url.hostname !== 'kylrx.test') return req.respond({ status: 204, body: '' });   // no other outside calls
    if (/\/firebase-config\.js$/.test(url.pathname)) return req.respond({ contentType: 'text/javascript', body: FIREBASE_STUB });
    // FAIL_FIRST=1: the first templates request fails, as on a cold server, to check the page recovers by itself.
    if (process.env.FAIL_FIRST && url.pathname === '/api/document-templates' && !global.__failedOnce) {
      global.__failedOnce = true;
      return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Service waking up' }) });
    }
    if (url.pathname.startsWith('/api/')) {
      const body = url.pathname === '/api/document-templates' ? { success: true, data: templates }
        : url.pathname.startsWith('/api/firestore/write-status') ? { accepting: true }
        : { success: true, data: [] };
      return req.respond({ contentType: 'application/json', body: JSON.stringify(body) });
    }
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return req.respond({ status: 404, body: '' });
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream';
    const headers = type === 'text/html' ? { 'Content-Security-Policy': serverCsp() } : {};
    req.respond({ contentType: type, headers, body: fs.readFileSync(file) });
  });
  await tab.goto(`${ORIGIN}/${page}`, { waitUntil: 'load', timeout: 30000 });
  await new Promise(r => setTimeout(r, 4500));
  // CLICK=<selector>: open a menu or dialog first, so it is checked and pictured too
  if (process.env.CLICK) { await tab.click(process.env.CLICK); await new Promise(r => setTimeout(r, 400)); }
  // UPLOAD=<file>: choose it through the page's own file input (the Bulk File Upload tab), as a person does
  let upload = null;
  if (process.env.UPLOAD) {
    const tabBtn = await tab.$('#tabBulk'); if (tabBtn) await tabBtn.click();
    const input = await tab.$('#fileInput');
    if (!input) upload = { error: 'no #fileInput on the page' };
    else {
      if (process.env.VIA_DROPZONE) {
        // the way a person starts: click the drop zone and pick the file in the chooser
        const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click('#dropZone')]);
        await chooser.accept([process.env.UPLOAD]);
      } else {
        await input.uploadFile(process.env.UPLOAD);
      }
      await new Promise(r => setTimeout(r, 5000));
      // AFTER_CLICK=<selector>: press a button once the previews are up (e.g. an Ingest button)
      // AFTER_CLICK may list several selectors separated by | : each is pressed in turn and
      // what the page then says is recorded, so every save button can be checked in one go.
      const clicks = [];
      for (const sel of (process.env.AFTER_CLICK || '').split('|').filter(Boolean)) {
        const found = await tab.evaluate((q) => { const el = document.querySelector(q); if (!el) return false; el.scrollIntoView(); return true; }, sel);
        if (!found) { clicks.push({ sel, said: 'BUTTON NOT FOUND' }); continue; }
        await tab.click(sel); await new Promise(r => setTimeout(r, 2500));
        let said;
        try { said = await tab.evaluate(() => { const o = document.getElementById('customAlertOverlay'); const t = (document.getElementById('customAlertTitle') || {}).textContent || ''; const m = (document.getElementById('customAlertMsg') || {}).textContent || ''; const vis = o && getComputedStyle(o).display !== 'none' && getComputedStyle(o).visibility !== 'hidden' && getComputedStyle(o).opacity !== '0'; if (o) { o.style.display = 'none'; o.classList.remove('active', 'show'); } return vis ? t + ' | ' + m.replace(/\s+/g, ' ').slice(0, 160) : '(no message)'; });; } catch (e) { said = "(page navigated to " + tab.url() + ")"; }
        clicks.push({ sel, said }); console.log('CLICK ' + sel + ' => ' + said);
        // WRITES_OUT=<file>: every write so far, saved after each click so a save that leaves the page keeps its writes
        if (process.env.WRITES_OUT) await saveWrites(tab);
      }
      if (process.env.WRITES_OUT) { await new Promise(r => setTimeout(r, 3000)); await saveWrites(tab); }
      global.__clicks = clicks;
      if (process.env.EVAL_AFTER) { try { console.log('EVAL:', JSON.stringify(await tab.evaluate(process.env.EVAL_AFTER))); } catch (e) { console.log('EVAL failed:', e.message); } }
      upload = await tab.evaluate(() => {
        const shown = (el) => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden') return false; } return true; };
        const titles = [...document.querySelectorAll('[id$="ParseResultTitle"], #parseResultMeta')].filter(e => e.textContent.trim() && shown(e)).map(e => e.textContent.trim().slice(0, 60));
        const refs = [...document.querySelectorAll('#referenceImportResults h3')].map(e => e.textContent.trim());
        const modal = document.getElementById('customAlertOverlay') || document.getElementById('customAlertModal');
        const alert = modal && shown(modal) ? ((document.getElementById('customAlertTitle') || {}).textContent || '') + ' | ' + ((document.getElementById('customAlertMsg') || {}).textContent || '').slice(0, 300) : null;
        return { titles, refs, alert };
      });
    }
  }
  if (process.env.TYPE) { await tab.keyboard.type(process.env.TYPE, { delay: 30 }); await new Promise(r => setTimeout(r, 300)); }

  const result = await tab.evaluate(() => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
    function bgOf(el) {
      const layers = [];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;          // gradient/image: skip
        const c = parse(cs.backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out);
      return out;
    }
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode;
      const text = t.textContent.trim();
      const el = t.parentElement;
      if (!text || !el || seen.has(el)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
      let hidden = false;
      for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) { hidden = true; break; } }
      if (hidden) continue;
      const fg = parse(cs.color); const bg = bgOf(el);
      if (!fg || !bg) continue;
      const f = blend(fg, bg);
      const L1 = lum(f), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      checked++;
      if (ratio < need) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), need, color: cs.color, bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`, sel: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') });
    }
    return { theme: document.documentElement.getAttribute('data-theme'), checked, failures, bodyBg: getComputedStyle(document.body).backgroundColor, cards: document.querySelectorAll('#template-grid > *').length,
      faIcons: document.querySelectorAll('i.fa, i.fas, i.far, i.fab, i.fa-solid, i.fa-regular, i[class*=" fa-"]').length,
      faFontLoaded: document.fonts.check('900 16px "Font Awesome 6 Free"') && [...document.fonts].some(f => /Font Awesome/.test(f.family) && f.status === 'loaded'),
      lucideUnconverted: document.querySelectorAll('i[data-lucide]').length,
      lucideSvgs: document.querySelectorAll('svg.lucide').length, loadError: /Could not load templates/.test(document.body.innerText) };
  });
  await tab.screenshot({ path: path.join(process.env.CONTRAST_SHOT_DIR || ROOT, `contrast-${page.replace('.html', '')}-${theme}.png`) });
  await browser.close();
  if (upload) console.log('UPLOAD:', JSON.stringify(upload, null, 1));
  if (global.__clicks) for (const c of global.__clicks) console.log('CLICK ' + c.sel + ' => ' + c.said);
  if (pageErrors.length) console.log('PAGE ERRORS:\n  ' + pageErrors.slice(0, 12).join('\n  '));
  console.log(`${page} [${result.theme}] body ${result.bodyBg}; ${result.cards} cards; load error shown: ${result.loadError}; icons: FA ${result.faIcons} (font loaded: ${result.faFontLoaded}), lucide svg ${result.lucideSvgs}, unconverted ${result.lucideUnconverted}; ${result.checked} texts checked; ${result.failures.length} below AA`);
  const grouped = {};
  for (const f of result.failures) { const k = f.color + ' on ' + f.bg; (grouped[k] ||= []).push(f); }
  for (const [k, list] of Object.entries(grouped).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(list.length).padStart(3)} x ${k} (ratio ${list[0].ratio}, need ${list[0].need}) e.g. "${list[0].text}" <${list[0].sel}>`);
  }
  process.exitCode = result.failures.length ? 1 : 0;
})().catch(err => { console.error(err); process.exit(2); });
