/**
 * Serves the app's pages from disk to headless Chrome as a signed-in super admin, with no
 * live backend: Firebase is an in-memory stand-in and /api/ calls get fixture answers.
 * Shared by tools/contrast-audit.js and tools/ui-sweep.js.
 *
 * Nothing here talks to a real Firebase project or server: every outside request other than
 * the font/icon CDNs is answered with an empty 204.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'http://kylrx.test';
const CDN = /^(cdnjs.cloudflare.com|cdn.jsdelivr.net|cdn.tailwindcss.com|fonts.googleapis.com|fonts.gstatic.com|unpkg.com)$/;

// The page's Content-Security-Policy, read from server.js so pages run under what production sends.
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

// server.js's allow-list of files under services/ and utils/ that browsers may load
let allowList = null;
function browserServices() {
  if (allowList) return allowList;
  const s = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const a = s.indexOf('const STATIC_BROWSER_SERVICES =');
  const b = s.indexOf('app.use((req, res, next) => {', a);
  allowList = new Function('return ' + s.slice(a, b).replace('const STATIC_BROWSER_SERVICES =', '').trim().replace(/;$/, ''))();
  return allowList;
}

// Saved from the template engine, so no tool ever initialises Firebase.
function templatesFixture() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'document-templates.json'), 'utf8'));
}

// Stands in for firebase-config.js. It exports every name the app imports from that module;
// a missing one is a module SyntaxError that stops the page, which would be the stand-in's
// fault, not the page's.
const FIREBASE_STUB = `
// The real module awaits its web config (a fetch) before anything that imports it runs, so
// page scripts start after DOMContentLoaded. The stand-in waits too, or pages that only work
// when they start early look fine here and hang in production.
await new Promise(r => setTimeout(r, Number(sessionStorage.getItem('__kylrxConfigDelay') || 400)));
window.__kylrxTenantFetch = true;   // as the real module: API calls go out once it has loaded
const user ={ uid: 'u1', email: 'admin@example.com', getIdToken: async () => 't', getIdTokenResult: async () => ({ claims: { orgId: 'org_a', role: 'super_admin' } }) };
export const auth = { currentUser: user, onAuthStateChanged: (cb) => { cb(user); return () => {}; } };
export const db = {};
export const storage = {};
window.auth = auth; window.db = db;   // as the real firebase-config.js does
export const tenantReady = Promise.resolve('org_a');
export const getActiveOrgId = () => 'org_a';
window.getActiveOrgId = getActiveOrgId;   // as the real firebase-config.js does
export const onAuthStateChanged = (a, cb) => { cb(user); return () => {}; };
export const signOut = async () => {};
export const signInWithEmailAndPassword = async () => ({ user });
export const isQuotaActive = () => false;
export const checkBackendFirebaseStatus = async () => ({ online: true });
// A small in-memory database: writes are kept and read back, and the one write the
// security rules forbid to browsers (counters) is refused, as production refuses it.
const store = new Map();
const writes = (window.__kylrxWrites = window.__kylrxWrites || JSON.parse(sessionStorage.getItem('__kylrxWrites') || '[]'));   // every write, for replaying against the real rules (WRITES_OUT)
const log = (op, path, data) => { writes.push({ op, path, data: JSON.parse(JSON.stringify(data === undefined ? null : data)) }); try { sessionStorage.setItem('__kylrxWrites', JSON.stringify(writes)); } catch (_) {} };
const parentOf = (p) => p.split('/').slice(0, -1).join('/');
const metadata = { hasPendingWrites: false, fromCache: false };
const docSnap = (path) => ({ id: path.split('/').pop(), ref: { path }, metadata, exists: () => store.has(path), data: () => store.get(path), get: (k) => (store.get(path) || {})[k] });
const querySnap = (col) => { const docs = [...store.keys()].filter(p => parentOf(p) === col).map(docSnap); return { empty: !docs.length, docs, size: docs.length, metadata, forEach: (fn) => docs.forEach(fn), docChanges: () => [] }; };
const refuse = (path) => { if (/\\/counters\\//.test(path)) { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e; } };
// references: collection/doc may start from another reference (doc(colRef, id), collection(docRef, 'sub'))
const joinPath = (base, p) => [base && base.path, ...p].filter(Boolean).join('/');
export const collection = (base, ...p) => ({ path: joinPath(base, p), type: 'collection', constraints: [] });
export const doc = (base, ...p) => { const path = joinPath(base, p); return { path, id: path.split('/').pop(), type: 'document' }; };
export const where = (field, op, value) => ({ kind: 'where', field: String(field), op, value: JSON.parse(JSON.stringify(value === undefined ? null : value)) });
export const orderBy = (field, dir) => ({ kind: 'orderBy', field: String(field), dir: dir || 'asc' });
export const limit = (n) => ({ kind: 'limit', n });
export const whereMyOrg = () => where('orgId', '==', 'org_a');
export const query = (ref, ...c) => ({ path: ref.path, type: 'query', constraints: [...(ref.constraints || []), ...c.filter(x => x && x.kind)] });
// every read, for replaying against the real security rules (READS_OUT)
const reads = (window.__kylrxReads = window.__kylrxReads || JSON.parse(sessionStorage.getItem('__kylrxReads') || '[]'));
const logRead = (how, t) => { if (!t || !t.path) return; reads.push({ how, path: t.path, doc: t.type === 'document', constraints: t.constraints || [], page: location.pathname }); try { sessionStorage.setItem('__kylrxReads', JSON.stringify(reads)); } catch (_) {} };
export const getDocs = async (ref) => { logRead('getDocs', ref); return querySnap(ref && ref.path); };
export const getDoc = async (ref) => { logRead('getDoc', ref); return docSnap(ref && ref.path); };
export const onSnapshot = (t, next) => { logRead('onSnapshot', t); setTimeout(() => next(t && t.type === 'document' ? docSnap(t.path) : querySnap(t && t.path))); return () => {}; };
export const setDoc = async (ref, data, opts) => { log(opts && opts.merge ? 'merge' : 'set', ref.path, data); refuse(ref.path); store.set(ref.path, opts && opts.merge ? { ...(store.get(ref.path) || {}), ...data } : data); };
export const addDoc = async (ref, data) => { const id = 'id' + store.size; log('set', ref.path + '/' + id, data); store.set(ref.path + '/' + id, data); return { id }; };
export const updateDoc = async (ref, data) => { log('update', ref.path, data); refuse(ref.path); store.set(ref.path, { ...(store.get(ref.path) || {}), ...data }); };
export const deleteDoc = async (ref) => { log('delete', ref.path); store.delete(ref.path); };
export const serverTimestamp = () => null; export const arrayUnion = (...a) => a; export const arrayRemove = (...a) => a; export const deleteField = () => null;
export const registerListener = () => {}; export const runTransaction = async () => {}; export const writeBatch = () => { const ops = []; const b = { set(r, d, o) { ops.push(() => setDoc(r, d, o)); return b; }, update(r, d) { ops.push(() => updateDoc(r, d)); return b; }, delete(r) { ops.push(() => deleteDoc(r)); return b; }, commit: async () => { for (const op of ops) await op(); } }; return b; };
export default {};
`;
const AUTH_STUB = `export function onAuthStateChanged(a, cb) { cb(a && a.currentUser); return () => {}; } export function signOut() { return Promise.resolve(); } export function getAuth() { return {}; }`;

// Pages that import Firebase straight from the CDN get stand-ins too, sharing firebase-config's
// in-memory store and signed-in user. Without them a page's whole module failed to load in
// the harness (and its buttons looked dead) for a reason production never has.
const FB = ORIGIN + '/firebase-config.js';
const CDN_STUBS = {
  'firebase-app': `export const initializeApp = () => ({}); export const getApps = () => []; export const getApp = () => ({}); export const setLogLevel = () => {};`,
  'firebase-auth': `import { auth } from '${FB}';
export const getAuth = () => auth;
export function onAuthStateChanged(a, cb) { cb(auth.currentUser); return () => {}; }
export const signOut = async () => {};
export const signInWithEmailAndPassword = async () => ({ user: auth.currentUser });
export const signInWithCustomToken = async () => ({ user: auth.currentUser });
export const signInAnonymously = async () => ({ user: auth.currentUser });
export const signInWithPopup = async () => ({ user: auth.currentUser });
export const signInWithRedirect = async () => {};
export const getRedirectResult = async () => null;
export const sendPasswordResetEmail = async () => {};
export class GoogleAuthProvider { addScope() {} setCustomParameters() {} }`,
  'firebase-firestore': `export * from '${FB}';
import { getDoc, getDocs } from '${FB}';
export const getDocFromCache = getDoc; export const getDocsFromCache = getDocs;
export const getFirestore = () => ({}); export const initializeFirestore = () => ({});
export const memoryLocalCache = () => ({}); export const persistentLocalCache = () => ({}); export const persistentMultipleTabManager = () => ({});
export const setLogLevel = () => {}; export const increment = (n) => n;
export const Timestamp = { now: () => ({ toDate: () => new Date(), seconds: Math.floor(Date.now() / 1000) }), fromDate: (d) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) }) };`,
  'firebase-storage': `export const getStorage = () => ({}); export const ref = (_s, p) => ({ fullPath: p || '' });
export const uploadBytes = async (r) => ({ ref: r }); export const uploadBytesResumable = (r) => ({ on() {}, then: (f) => Promise.resolve(f && f({ ref: r })) });
export const getDownloadURL = async () => 'about:blank'; export const deleteObject = async () => {}; export const listAll = async () => ({ items: [], prefixes: [] });`,
};

/**
 * Prepares a tab: a signed-in admin's session in the given theme, and every request answered
 * from disk or stubs. Returns { pageErrors } which collects page errors (and console errors).
 */
async function prepareTab(tab, { theme = 'dark', palette = process.env.PALETTE || '', allConsole = false, failFirst = false } = {}) {
  await tab.evaluateOnNewDocument((t, p) => { try {
    localStorage.setItem('kylrx_theme', t);
    if (p) localStorage.setItem('kylrx_palette', p); else localStorage.removeItem('kylrx_palette');
    // what a signed-in admin's session holds; some pages check these before anything else
    localStorage.setItem('hr_logged_in', 'true'); localStorage.setItem('userRole', 'super_admin'); localStorage.setItem('orgId', 'org_a');
  } catch (_) {} }, theme, palette);
  const pageErrors = [];
  tab.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  // The harness origin is plain http, so Chrome warns about every download; production is HTTPS.
  tab.on('console', (m) => { if ((m.type() === 'error' || allConsole) && !/loaded over an insecure connection/.test(m.text())) pageErrors.push('console(' + m.type() + '): ' + m.text()); });
  const templates = templatesFixture();
  const csp = serverCsp();
  let failedOnce = false;
  await tab.setRequestInterception(true);
  tab.on('request', (req) => {
    const url = new URL(req.url());
    const cdnFirebase = url.hostname === 'www.gstatic.com' && (url.pathname.match(/\/(firebase-[a-z-]+)\.js$/) || [])[1];
    if (cdnFirebase) return req.respond({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: CDN_STUBS[cdnFirebase] || 'export {};' });
    if (/firebase-auth\.js$/.test(url.pathname)) return req.respond({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: AUTH_STUB });
    if (CDN.test(url.hostname)) return req.continue();                              // icon and web fonts, as in production
    if (url.hostname !== 'kylrx.test') return req.respond({ status: 204, body: '' });   // no other outside calls
    if (/\/firebase-config\.js$/.test(url.pathname)) return req.respond({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: FIREBASE_STUB });
    // failFirst: the first templates request fails, as on a cold server, to check the page recovers by itself.
    if (failFirst && url.pathname === '/api/document-templates' && !failedOnce) {
      failedOnce = true;
      return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Service waking up' }) });
    }
    if (url.pathname.startsWith('/api/')) {
      const body = url.pathname === '/api/document-templates' ? { success: true, data: templates }
        : url.pathname === '/api/admin/org-members' ? JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'org-members.json'), 'utf8'))
        : url.pathname.startsWith('/api/firestore/write-status') ? { accepting: true }
        : { success: true, data: [] };
      return req.respond({ contentType: 'application/json', body: JSON.stringify(body) });
    }
    // production serves only allow-listed files under services/ and utils/; so does the harness,
    // or a page that loads a refused script looks fine here and is broken live
    if (/^\/(services|utils)\//i.test(url.pathname) && !browserServices().has(decodeURIComponent(url.pathname).toLowerCase())) return req.respond({ status: 404, body: '' });
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return req.respond({ status: 404, body: '' });
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    const headers = type === 'text/html' ? { 'Content-Security-Policy': csp } : {};
    req.respond({ contentType: type, headers, body: fs.readFileSync(file) });
  });
  return { pageErrors };
}

module.exports = { ROOT, ORIGIN, CDN, serverCsp, templatesFixture, FIREBASE_STUB, AUTH_STUB, prepareTab };
