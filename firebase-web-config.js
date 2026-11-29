/**
 * Firebase web app configuration: the ONE place the browser learns which Firebase project to use.
 *
 * Handover step: replace every CHANGE_ME value below with your own web app's config
 * (Firebase console > Project settings > General > Your apps > Web app > SDK setup and configuration > Config).
 * These values identify the project to the browser; they are public by design, and access is
 * protected by Firebase Authentication and the Firestore / Storage security rules.
 */
const placeholders = {
    apiKey: 'CHANGE_ME',
    authDomain: 'CHANGE_ME.firebaseapp.com',
    projectId: 'CHANGE_ME',
    storageBucket: 'CHANGE_ME.firebasestorage.app',
    messagingSenderId: 'CHANGE_ME',
    appId: 'CHANGE_ME'
};

// Local development: an optional, git-ignored firebase-web-config.local.js replaces the placeholders.
// It is only looked for on this machine. Deployed hosts never have the file, and asking for it on
// every page load produced a 404 (logged as a server error) for each visitor.
const isLocalHost = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
const local = isLocalHost
    ? await import('./firebase-web-config.local.js').then(m => m.firebaseWebConfigLocal, () => null)
    : null;

/**
 * Deployed hosts have no local override, so the config comes from the server, which builds
 * it from its environment (GET /api/public-config). Keeping the values out of this file is
 * deliberate and enforced by tests/firebase-web-config-committed.test.mjs: it means the repo
 * carries no project-specific values and a host is repointed by changing env vars alone.
 * Any failure falls through to the placeholders, exactly as before.
 */
async function fromServer() {
    try {
        const res = await fetch('/api/public-config', { credentials: 'same-origin' });
        if (!res.ok) return null;
        const cfg = (await res.json()).firebase;
        if (!cfg || Object.values(cfg).some(v => !v || String(v).includes('CHANGE_ME'))) return null;
        return cfg;
    } catch (_) {
        return null;
    }
}

/*
 * Every page waited for this request before any of its scripts could run - on every visit -
 * because it sits under a top-level await that everything importing firebase-config.js
 * shares. The config is public (see above) and changes only when the host is repointed, so
 * the last answer is kept in the browser: a returning visit starts at once with it, and the
 * request still goes out in the background to keep the copy current.
 */
const SAVED_KEY = 'kylrx_web_config';
function savedConfig() {
    try {
        const v = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
        return v && v.apiKey && v.projectId && !Object.values(v).some(x => String(x).includes('CHANGE_ME')) ? v : null;
    } catch (_) { return null; }
}
async function fromServerAndSave() {
    const cfg = await fromServer();
    if (cfg) { try { localStorage.setItem(SAVED_KEY, JSON.stringify(cfg)); } catch (_) { /* storage blocked: the next visit asks again */ } }
    return cfg;
}
const saved = local ? null : savedConfig();
if (saved) fromServerAndSave();          // refresh the copy; this visit does not wait for it

// Local override wins, so development never makes this request and its behaviour is unchanged.
export const firebaseWebConfig = local || saved || (await fromServerAndSave()) || placeholders;

/** True once the placeholders have been replaced */
export const isFirebaseWebConfigSet = () => !Object.values(firebaseWebConfig).some(v => String(v).includes('CHANGE_ME'));
