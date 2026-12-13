/**
 * Platform owner console (routes/platform.js, platform-companies.html) and the shared company
 * provisioning service (services/organization-provisioning.js).
 *
 * Only account ids in KYLRX_PLATFORM_OWNER_UIDS may list or create companies; a company's own
 * Super Admin may not. An existing login is reused only when it belongs to no company, and a
 * failed creation leaves no login behind.
 */
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'owner-uid-1';

let server;
let baseUrl;
const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '10m' });
const as = (id, role = 'Super Admin', orgId = 'org_some_customer') =>
    ({ Authorization: `Bearer ${token({ id, role, email: `${id}@example.test`, orgId })}` });
const call = async (method, p, headers, body) => {
    const res = await fetch(`${baseUrl}/api${p}`, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};

// Firebase Authentication as the owner check sees it: the owner login, plus a look-alike
let ownerLogin;
const platform = require('../routes/platform');
const useOwnerLogin = (login) => {
    ownerLogin = login;
    platform._setOwnerAuthForTests(() => ({
        async getUserByEmail(email) {
            if (ownerLogin && email === ownerLogin.email) return ownerLogin;
            throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
        }
    }));
};

before(async () => {
    useOwnerLogin({ uid: OWNER, email: platform.PLATFORM_OWNER_EMAIL, emailVerified: true, disabled: false });
    const { default: serverModule } = await import('../server.js');
    await serverModule.dynamicRoutesLoaded;
    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('who can use the platform console', () => {
    it('needs a sign-in', async () => {
        assert.equal((await call('GET', '/platform/me', {})).status, 401);
        assert.equal((await call('GET', '/platform/companies', {})).status, 401);
    });

    it('the owner is info.kylrxai@gmail.com', () => {
        assert.equal(platform.PLATFORM_OWNER_EMAIL, 'info.kylrxai@gmail.com');
    });

    it('only the owner login is told it is the owner', async () => {
        assert.equal((await call('GET', '/platform/me', as('someone'))).body.isOwner, false);
        assert.equal((await call('GET', '/platform/me', as(OWNER))).body.isOwner, true);
    });

    it('putting the owner email in a token or profile grants nothing; only the login itself counts', async () => {
        const impostor = { Authorization: `Bearer ${token({ id: 'impostor', uid: OWNER, role: 'Super Admin', email: 'info.kylrxai@gmail.com', orgId: 'org_x' })}` };
        assert.equal((await call('GET', '/platform/me', impostor)).body.isOwner, false);
        assert.equal((await call('GET', '/platform/companies', impostor)).status, 403);
    });

    it("a company's Super Admin cannot list or create companies", async () => {
        const admin = as('customer-admin', 'Super Admin');
        assert.equal((await call('GET', '/platform/companies', admin)).status, 403);
        const res = await call('POST', '/platform/companies', admin, { companyName: 'Sneaky Co', adminName: 'X', adminEmail: 'x@sneaky.test' });
        assert.equal(res.status, 403);
        assert.equal(res.body.error, 'Only the platform owner can do this.');
    });

    it('nobody is the owner if the owner login is missing, unverified or disabled', async () => {
        const good = ownerLogin;
        try {
            for (const login of [null, { ...good, emailVerified: false }, { ...good, disabled: true }]) {
                useOwnerLogin(login);
                assert.equal((await call('GET', '/platform/me', as(OWNER))).body.isOwner, false);
                assert.equal((await call('GET', '/platform/companies', as(OWNER))).status, 403);
            }
        } finally {
            useOwnerLogin(good);
        }
    });

    it('the owner can list companies', async () => {
        const res = await call('GET', '/platform/companies', as(OWNER));
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.ok(Array.isArray(res.body.companies));
    });
});

describe('adding a company: request checks', () => {
    const post = (body) => call('POST', '/platform/companies', as(OWNER), body);

    it('refuses missing fields, a bad email and a name with no letters or numbers', async () => {
        assert.equal((await post({ adminName: 'A', adminEmail: 'a@b.test' })).status, 400);
        assert.equal((await post({ companyName: 'Acme', adminEmail: 'a@b.test' })).status, 400);
        assert.equal((await post({ companyName: 'Acme', adminName: 'A' })).status, 400);
        assert.equal((await post({ companyName: 'Acme', adminName: 'A', adminEmail: 'not-an-email' })).status, 400);
        assert.equal((await post({ companyName: '!!!', adminName: 'A', adminEmail: 'a@b.test' })).status, 400);
    });

    it('refuses a reserved company name', async () => {
        const res = await post({ companyName: 'Kylrx', adminName: 'A', adminEmail: 'a@b.test' });
        assert.equal(res.status, 409);
        assert.match(res.body.error, /reserved/);
    });

    it('without Firebase Admin configured, says so and creates nothing', async () => {
        const res = await post({ companyName: 'Offline Co', adminName: 'A', adminEmail: 'a@offline.test' });
        assert.equal(res.status, 503);
        assert.equal(res.body.temporaryPassword, undefined);
    });
});

describe('sending a company admin a password reset email', () => {
    const { tenantStorage } = require('../config/tenant');
    const outside = (fn) => tenantStorage.exit(fn);
    const db = () => require('../config/firebase').db;
    const reset = (orgId, headers = as(OWNER), body) => call('POST', `/platform/companies/${orgId}/password-reset`, headers, body);
    let logins;

    before(async () => {
        await outside(async () => {
            await db().collection('organizations').doc('org_reset_co').set({ displayName: 'Reset Co', creatorEmail: 'Boss@ResetCo.test' });
            await db().collection('organizations').doc('org_no_admin').set({ displayName: 'No Admin Co' });
            await db().collection('organizations').doc('org_no_login').set({ displayName: 'No Login Co', creatorEmail: 'ghost@nologin.test' });
            await db().collection('organizations').doc('org_switched_off').set({ displayName: 'Off Co', creatorEmail: 'off@offco.test' });
        });
        logins = {
            [platform.PLATFORM_OWNER_EMAIL]: { uid: OWNER, email: platform.PLATFORM_OWNER_EMAIL, emailVerified: true, disabled: false },
            'boss@resetco.test': { uid: 'boss-1', email: 'boss@resetco.test', disabled: false },
            'off@offco.test': { uid: 'off-1', email: 'off@offco.test', disabled: true }
        };
        platform._setOwnerAuthForTests(() => ({
            async getUserByEmail(email) {
                if (logins[email]) return logins[email];
                throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
            }
        }));
    });
    after(() => useOwnerLogin({ uid: OWNER, email: platform.PLATFORM_OWNER_EMAIL, emailVerified: true, disabled: false }));

    it("only the owner can ask; a company's Super Admin cannot", async () => {
        assert.equal((await reset('org_reset_co', {})).status, 401);
        assert.equal((await reset('org_reset_co', as('boss-1', 'Super Admin', 'org_reset_co'))).status, 403);
    });

    it('takes the email from the company record, never from the request', async () => {
        const res = await reset('org_reset_co', as(OWNER), { adminEmail: 'attacker@evil.test' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.adminEmail, 'boss@resetco.test');
        assert.equal(res.body.orgId, 'org_reset_co');
    });

    it('records who asked, in the platform audit log', async () => {
        await reset('org_reset_co');
        const rows = await outside(async () => (await db().collection('platform_audit').get()).docs.map(d => d.data()));
        const row = rows.find(r => r.action === 'PASSWORD_RESET_REQUESTED' && r.orgId === 'org_reset_co');
        assert.ok(row, 'audit row written');
        assert.equal(row.by, OWNER);
        assert.equal(row.adminEmail, 'boss@resetco.test');
    });

    it('refuses a bad id, an unknown company, a company with no admin email, no login, or a switched-off login', async () => {
        assert.equal((await reset('bad%20id')).status, 400);
        assert.equal((await reset('org_does_not_exist')).status, 404);
        assert.equal((await reset('org_no_admin')).status, 409);
        const ghost = await reset('org_no_login');
        assert.equal(ghost.status, 404);
        assert.match(ghost.body.error, /no login/);
        assert.equal((await reset('org_switched_off')).status, 409);
    });
});

describe('disabling, removing and restoring a company', () => {
    const { tenantStorage } = require('../config/tenant');
    const outside = (fn) => tenantStorage.exit(fn);
    const db = () => require('../config/firebase').db;
    const setStatus = (orgId, body, headers = as(OWNER)) => call('POST', `/platform/companies/${orgId}/status`, headers, body);
    let logins;
    let calls;

    before(async () => {
        await outside(async () => {
            await db().collection('organizations').doc('org_shut_co').set({ displayName: 'Shut Co', creatorEmail: 'boss@shutco.test' });
            await db().collection('organizations').doc('org_owner_home').set({ displayName: 'Owner Home' });
            await db().collection('users').doc('shut-boss').set({ orgId: 'org_shut_co', role: 'Super Admin', email: 'boss@shutco.test' });
            await db().collection('users').doc('shut-staff').set({ orgId: 'org_shut_co', role: 'Employee', email: 'staff@shutco.test' });
            await db().collection('users').doc('shut-left').set({ orgId: 'org_shut_co', role: 'Employee', email: 'left@shutco.test' });
            await db().collection('users').doc(OWNER).set({ orgId: 'org_owner_home', role: 'Super Admin', email: platform.PLATFORM_OWNER_EMAIL });
        });
        // shut-left was already switched off by its own company
        logins = {
            [OWNER]: { uid: OWNER, email: platform.PLATFORM_OWNER_EMAIL, emailVerified: true, disabled: false },
            'shut-boss': { uid: 'shut-boss', disabled: false },
            'shut-staff': { uid: 'shut-staff', disabled: false },
            'shut-left': { uid: 'shut-left', disabled: true }
        };
        calls = [];
        platform._setOwnerAuthForTests(() => ({
            async getUserByEmail(email) {
                const u = Object.values(logins).find((l) => l.email === email);
                if (u) return u;
                throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
            },
            async getUser(uid) {
                if (logins[uid]) return logins[uid];
                throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
            },
            async updateUser(uid, patch) { calls.push(['update', uid, patch.disabled]); logins[uid].disabled = patch.disabled; },
            async revokeRefreshTokens(uid) { calls.push(['revoke', uid]); }
        }));
    });
    after(async () => {
        await outside(() => db().collection('users').doc(OWNER).delete());
        useOwnerLogin({ uid: OWNER, email: platform.PLATFORM_OWNER_EMAIL, emailVerified: true, disabled: false });
    });

    it("only the owner can do it; a company's Super Admin cannot", async () => {
        assert.equal((await setStatus('org_shut_co', { status: 'disabled' }, {})).status, 401);
        assert.equal((await setStatus('org_shut_co', { status: 'disabled' }, as('shut-boss', 'Super Admin', 'org_shut_co'))).status, 403);
    });

    it('refuses a bad id, an unknown company, an unknown status, and the owner\'s own company', async () => {
        assert.equal((await setStatus('bad%20id', { status: 'disabled' })).status, 400);
        assert.equal((await setStatus('org_shut_co', { status: 'deleted' })).status, 400);
        assert.equal((await setStatus('org_does_not_exist', { status: 'disabled' })).status, 404);
        const own = await setStatus('org_owner_home', { status: 'disabled' });
        assert.equal(own.status, 409);
        assert.match(own.body.error, /your own company/);
    });

    it('removing needs the company ID typed exactly', async () => {
        assert.equal((await setStatus('org_shut_co', { status: 'removed' })).status, 400);
        assert.equal((await setStatus('org_shut_co', { status: 'removed', confirm: 'org_shut' })).status, 400);
        assert.equal(calls.length, 0, 'nothing switched off');
    });

    it('disabling switches off and signs out every login, and the API then refuses the company', async () => {
        assert.equal((await call('GET', '/tours', as('shut-staff', 'Employee', 'org_shut_co'))).status, 200);
        const res = await setStatus('org_shut_co', { status: 'disabled' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.loginsChanged, 2);
        assert.equal(logins['shut-boss'].disabled, true);
        assert.equal(logins['shut-staff'].disabled, true);
        assert.ok(calls.some((c) => c[0] === 'revoke' && c[1] === 'shut-staff'));
        const blocked = await call('GET', '/tours', as('shut-staff', 'Employee', 'org_shut_co'));
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.code, 'org_disabled');
        const list = await call('GET', '/platform/companies', as(OWNER));
        assert.equal(list.body.companies.find((c) => c.orgId === 'org_shut_co').status, 'disabled');
    });

    it('turning it back on restores only the logins it switched off', async () => {
        const res = await setStatus('org_shut_co', { status: 'active' });
        assert.equal(res.status, 200);
        assert.equal(res.body.loginsChanged, 2);
        assert.equal(logins['shut-boss'].disabled, false);
        assert.equal(logins['shut-left'].disabled, true, 'the company switched this one off itself');
        assert.equal((await call('GET', '/tours', as('shut-staff', 'Employee', 'org_shut_co'))).status, 200);
    });

    it('removing keeps the records, blocks the company, and can be restored', async () => {
        const res = await setStatus('org_shut_co', { status: 'removed', confirm: 'org_shut_co' });
        assert.equal(res.status, 200);
        const org = await outside(async () => (await db().collection('organizations').doc('org_shut_co').get()).data());
        assert.equal(org.platformStatus, 'removed');
        assert.equal(org.displayName, 'Shut Co', 'nothing erased');
        assert.equal((await call('GET', '/tours', as('shut-boss', 'Super Admin', 'org_shut_co'))).status, 403);
        assert.equal((await setStatus('org_shut_co', { status: 'active' })).status, 200);
        assert.equal(logins['shut-boss'].disabled, false);
    });

    it('every change is in the platform audit log', async () => {
        const rows = await outside(async () => (await db().collection('platform_audit').get()).docs.map(d => d.data()));
        for (const action of ['COMPANY_DISABLED', 'COMPANY_ENABLED', 'COMPANY_REMOVED']) {
            assert.ok(rows.some((r) => r.action === action && r.orgId === 'org_shut_co' && r.by === OWNER), action);
        }
    });
});

// ---- provisioning service, with fake auth and database ----

function fakeDb(seed = {}) {
    const docs = new Map(Object.entries(seed));
    const ref = (p) => ({
        path: p,
        get: async () => ({ exists: docs.has(p), data: () => docs.get(p) }),
        collection: (c) => ({ doc: (id) => ref(`${p}/${c}/${id}`) })
    });
    return {
        docs,
        failTransaction: null,
        collection: (c) => ({ doc: (id) => ref(`${c}/${id}`) }),
        async runTransaction(fn) {
            const writes = [];
            await fn({ get: (r) => r.get(), set: (r, data) => writes.push([r.path, data]) });
            if (this.failTransaction) throw this.failTransaction;
            for (const [p, data] of writes) docs.set(p, { ...(docs.get(p) || {}), ...data });
        }
    };
}

function fakeAuth(existing = []) {
    const users = new Map(existing.map(u => [u.email, { ...u }]));
    const log = [];
    let n = 0;
    return {
        users, log,
        async createUser({ email, password, displayName }) {
            if (users.has(email)) { const e = new Error('exists'); e.code = 'auth/email-already-exists'; throw e; }
            const u = { uid: `new-${++n}`, email, password, displayName };
            users.set(email, u);
            log.push(['create', u.uid]);
            return u;
        },
        async getUserByEmail(email) { return users.get(email); },
        async updateUser(uid, data) { log.push(['update', uid]); Object.assign([...users.values()].find(u => u.uid === uid), data); },
        async setCustomUserClaims(uid, claims) { log.push(['claims', uid, claims]); [...users.values()].find(u => u.uid === uid).customClaims = claims; },
        async deleteUser(uid) { log.push(['delete', uid]); for (const [k, u] of users) if (u.uid === uid) users.delete(k); }
    };
}

describe('provisioning service', () => {
    const { provisionOrganization, generatePassword, orgIdFor, ProvisionError } = require('../services/organization-provisioning');
    const input = (extra = {}) => ({
        fullName: 'Priya Sharma', email: 'Priya@Acme.test', password: 'Str0ng!pass',
        organization: { displayName: 'Acme Traders', legalName: 'Acme Traders' }, ...extra
    });
    const deps = (auth, db) => ({ auth, db, timestamp: () => 'TS' });

    it('makes the company id the same way the sign-up always has', () => {
        assert.equal(orgIdFor('Acme Traders'), 'org_acme_traders');
        assert.equal(orgIdFor('Gradroute'), 'org_gradroute');
    });

    it('generates strong one-time passwords', () => {
        const seen = new Set();
        for (let i = 0; i < 50; i++) {
            const p = generatePassword();
            assert.equal(p.length, 18);
            assert.match(p, /[A-Z]/); assert.match(p, /[a-z]/); assert.match(p, /[0-9]/); assert.match(p, /[!@#$%*?-]/);
            seen.add(p);
        }
        assert.equal(seen.size, 50);
    });

    it('creates the login, the Super Admin claims, the profile, the company and its counter', async () => {
        const auth = fakeAuth(); const db = fakeDb();
        const out = await provisionOrganization(input(), deps(auth, db));
        assert.deepEqual(out, { uid: 'new-1', orgId: 'org_acme_traders', adopted: false });
        assert.deepEqual(auth.users.get('priya@acme.test').customClaims, { role: 'super_admin', super_admin: true, orgId: 'org_acme_traders' });
        assert.equal(db.docs.get('users/new-1').orgId, 'org_acme_traders');
        assert.equal(db.docs.get('users/new-1').role, 'super_admin');
        const org = db.docs.get('organizations/org_acme_traders');
        assert.deepEqual([org.displayName, org.creatorUid, org.officialEmail, org.orgConfigured], ['Acme Traders', 'new-1', 'priya@acme.test', true]);
        assert.equal(db.docs.get('organizations/org_acme_traders/counters/employees').prefix, 'EMP');
    });

    it('refuses a company that already exists, before creating any login', async () => {
        const auth = fakeAuth(); const db = fakeDb({ 'organizations/org_acme_traders': { displayName: 'Acme Traders' } });
        await assert.rejects(provisionOrganization(input(), deps(auth, db)), (e) => e instanceof ProvisionError && e.status === 409);
        assert.equal(auth.log.length, 0);
    });

    it('refuses a reserved name before touching logins', async () => {
        const auth = fakeAuth();
        await assert.rejects(provisionOrganization(input({ organization: { displayName: 'Kylrx' } }), deps(auth, fakeDb())),
            (e) => e.status === 409 && /reserved/.test(e.message));
        assert.equal(auth.log.length, 0);
    });

    it('refuses a short password', async () => {
        await assert.rejects(provisionOrganization(input({ password: 'short' }), deps(fakeAuth(), fakeDb())), (e) => e.status === 400);
    });

    it('the public sign-up never takes over an existing login', async () => {
        const auth = fakeAuth([{ uid: 'u-free', email: 'priya@acme.test' }]);
        await assert.rejects(provisionOrganization(input(), deps(auth, fakeDb())), (e) => e.status === 409 && e.code === 'auth/email-already-in-use');
        assert.equal(auth.log.length, 0);
    });

    it('the owner can reuse a login that belongs to no company, with the new password', async () => {
        const auth = fakeAuth([{ uid: 'u-free', email: 'priya@acme.test', password: 'old' }]);
        const db = fakeDb();
        const out = await provisionOrganization(input({ adoptExistingLogin: true }), deps(auth, db));
        assert.deepEqual(out, { uid: 'u-free', orgId: 'org_acme_traders', adopted: true });
        assert.equal(auth.users.get('priya@acme.test').password, 'Str0ng!pass');
        assert.equal(db.docs.get('users/u-free').orgId, 'org_acme_traders');
    });

    it("refuses a login that already belongs to another company, by claim or by profile", async () => {
        const byClaim = fakeAuth([{ uid: 'u-b', email: 'priya@acme.test', customClaims: { orgId: 'org_bosco' } }]);
        await assert.rejects(provisionOrganization(input({ adoptExistingLogin: true }), deps(byClaim, fakeDb())),
            (e) => e.status === 409 && e.code === 'email-in-other-company' && /org_bosco/.test(e.message));
        assert.ok(!byClaim.log.some(([a]) => a === 'update' || a === 'claims'));

        const byProfile = fakeAuth([{ uid: 'u-p', email: 'priya@acme.test' }]);
        const db = fakeDb({ 'users/u-p': { orgId: 'org_gradroute' } });
        await assert.rejects(provisionOrganization(input({ adoptExistingLogin: true }), deps(byProfile, db)), (e) => e.code === 'email-in-other-company');
    });

    it('an older profile with no company recorded counts as the original company, so it is refused', async () => {
        const auth = fakeAuth([{ uid: 'u-old', email: 'priya@acme.test' }]);
        const db = fakeDb({ 'users/u-old': { name: 'Old record' } });
        await assert.rejects(provisionOrganization(input({ adoptExistingLogin: true }), deps(auth, db)), (e) => e.code === 'email-in-other-company');
    });

    it('if the database write fails, the new login is deleted and nothing is saved', async () => {
        const auth = fakeAuth(); const db = fakeDb();
        db.failTransaction = new Error('boom');
        await assert.rejects(provisionOrganization(input(), deps(auth, db)), /boom/);
        assert.deepEqual(auth.log.map(([a]) => a), ['create', 'claims', 'delete']);
        assert.equal(auth.users.size, 0);
        assert.equal(db.docs.size, 0);
    });

    it('if the database write fails for a reused login, its old claims are put back', async () => {
        const auth = fakeAuth([{ uid: 'u-free', email: 'priya@acme.test', customClaims: { beta: true } }]);
        const db = fakeDb();
        db.failTransaction = Object.assign(new Error('RESOURCE_EXHAUSTED'), { code: 8 });
        await assert.rejects(provisionOrganization(input({ adoptExistingLogin: true }), deps(auth, db)), (e) => e.status === 503);
        assert.deepEqual(auth.users.get('priya@acme.test').customClaims, { beta: true });
        assert.ok(auth.users.has('priya@acme.test'), 'a reused login is never deleted');
    });
});

// A database with collections, where-queries, batches and sub-collections, for the delete
function treeDb(seed) {
    const docs = new Map(Object.entries(seed)); // 'col/id' or 'organizations/x/sub/id' -> data
    const ref = (p) => ({
        path: p, id: p.split('/').pop(),
        async delete() { docs.delete(p); },
        collection: (name) => col(`${p}/${name}`),
        async listCollections() {
            const subs = new Set([...docs.keys()].filter((k) => k.startsWith(p + '/')).map((k) => k.slice(p.length + 1).split('/')[0]));
            return [...subs].map((name) => col(`${p}/${name}`));
        }
    });
    const col = (cp) => {
        const direct = () => [...docs.keys()].filter((k) => k.startsWith(cp + '/') && k.slice(cp.length + 1).split('/').length === 1);
        const query = (pred, lim = Infinity) => ({
            where: (f, op, v) => query((d) => pred(d) && d[f] === v, lim),
            limit: (n) => query(pred, n),
            async get() {
                const out = direct().filter((k) => pred(docs.get(k))).slice(0, lim).map((k) => ({ id: k.split('/').pop(), ref: ref(k), data: () => docs.get(k) }));
                return { empty: !out.length, docs: out };
            }
        });
        return { id: cp.split('/').pop(), doc: (id) => ref(`${cp}/${id}`), ...query(() => true) };
    };
    return {
        docs,
        collection: col,
        async listCollections() { return [...new Set([...docs.keys()].map((k) => k.split('/')[0]))].map(col); },
        batch() { const ops = []; return { delete: (r) => ops.push(r), async commit() { for (const r of ops) await r.delete(); } }; }
    };
}

describe('permanently deleting a company (service)', () => {
    const { deleteOrganizationData } = require('../services/organization-deletion');
    const seed = () => ({
        'organizations/org_gone': { displayName: 'Gone Ltd', platformStatus: 'removed' },
        'organizations/org_gone/employee_finance/e1': { pan: 'X' },
        'organizations/org_keep': { displayName: 'Keep Co' },
        'users/u1': { orgId: 'org_gone' }, 'users/u2': { orgId: 'org_gone' }, 'users/owner': { orgId: 'org_gone' },
        'users/k1': { orgId: 'org_keep' },
        'leave_requests/l1': { orgId: 'org_gone' }, 'leave_requests/l2': { orgId: 'org_keep' },
        'payroll_runs/p1': { orgId: 'org_gone' },
        'platform_audit/a1': { orgId: 'org_gone', action: 'COMPANY_REMOVED' },
        'system_config/s1': { orgId: 'org_gone' }
    });
    const auth = () => {
        const deleted = [];
        return { deleted, async deleteUsers(uids) { deleted.push(...uids); return { successCount: uids.length, failureCount: 0, errors: [] }; } };
    };

    it("erases the company's logins, records, files and company record, and nothing else", async () => {
        const db = treeDb(seed()); const a = auth(); const prefixes = [];
        const out = await deleteOrganizationData('org_gone', { db, auth: a, bucket: { async deleteFiles(o) { prefixes.push(o.prefix); } }, keep: ['owner'], extraUids: ['u-extra'] });
        assert.deepEqual(a.deleted.sort(), ['u-extra', 'u1', 'u2']);
        for (const k of ['organizations/org_gone', 'organizations/org_gone/employee_finance/e1', 'users/u1', 'leave_requests/l1', 'payroll_runs/p1']) {
            assert.ok(!db.docs.has(k), k + ' deleted');
        }
        for (const k of ['organizations/org_keep', 'users/k1', 'leave_requests/l2', 'platform_audit/a1', 'system_config/s1']) {
            assert.ok(db.docs.has(k), k + ' kept');
        }
        assert.deepEqual(prefixes, ['orgs/org_gone/']);
        assert.equal(out.logins, 3);
        assert.equal(out.files, 'deleted');
        assert.equal(out.collections.leave_requests, 1);
    });

    it('if a login cannot be deleted, no record is touched', async () => {
        const db = treeDb(seed());
        const failing = { async deleteUsers(uids) { return { successCount: 0, failureCount: uids.length, errors: uids.map((u, index) => ({ index, error: { code: 'auth/internal-error' } })) }; } };
        await assert.rejects(deleteOrganizationData('org_gone', { db, auth: failing }), /could not be deleted/);
        assert.ok(db.docs.has('leave_requests/l1') && db.docs.has('organizations/org_gone'));
    });

    it('a project with no Storage bucket (Spark plan) still finishes: there are no files', async () => {
        const db = treeDb(seed());
        const noBucket = { async deleteFiles() { throw Object.assign(new Error('The specified bucket does not exist.'), { code: 404 }); } };
        const out = await deleteOrganizationData('org_gone', { db, auth: auth(), bucket: noBucket });
        assert.equal(out.files, 'none');
        assert.ok(!db.docs.has('organizations/org_gone'), 'company record deleted');
    });

    it('any other Storage error does not stop the delete, and is reported', async () => {
        const db = treeDb(seed());
        const denied = { async deleteFiles() { throw Object.assign(new Error('Permission denied'), { code: 403 }); } };
        const out = await deleteOrganizationData('org_gone', { db, auth: auth(), bucket: denied });
        assert.equal(out.files, 'failed');
        assert.match(out.filesError, /Permission denied/);
        assert.ok(!db.docs.has('organizations/org_gone'));
    });

    it('a step that fails says which step, and leaves the company record for a retry', async () => {
        const db = treeDb(seed());
        const broken = { ...db, batch() { return { delete() {}, async commit() { throw new Error('quota exceeded'); } }; } };
        await assert.rejects(deleteOrganizationData('org_gone', { db: broken, auth: auth() }), /stopped at "deleting records": quota exceeded/);
        assert.ok(db.docs.has('organizations/org_gone'), 'still listed as removed');
    });

    it('a login that is already gone does not stop it', async () => {
        const db = treeDb(seed());
        const gone = { async deleteUsers(uids) { return { successCount: 0, failureCount: uids.length, errors: uids.map((u, index) => ({ index, error: { code: 'auth/user-not-found' } })) }; } };
        await deleteOrganizationData('org_gone', { db, auth: gone });
        assert.ok(!db.docs.has('organizations/org_gone'));
    });
});

describe('permanently deleting a company (route)', () => {
    const { tenantStorage } = require('../config/tenant');
    const outside = (fn) => tenantStorage.exit(fn);
    const db = () => require('../config/firebase').db;
    const del = (orgId, body, headers = as(OWNER)) => call('POST', `/platform/companies/${orgId}/delete`, headers, body);
    let ran;

    before(async () => {
        await outside(async () => {
            await db().collection('organizations').doc('org_del_removed').set({ displayName: 'Del Removed', platformStatus: 'removed', creatorEmail: 'a@del.test' });
            await db().collection('organizations').doc('org_del_active').set({ displayName: 'Del Active' });
            await db().collection('organizations').doc('org_owner_house').set({ displayName: 'Owner House' });
            await db().collection('users').doc(OWNER).set({ orgId: 'org_owner_house', role: 'Super Admin' });
        });
        ran = [];
        const fakeDb = treeDb({ 'organizations/org_del_removed': {}, 'users/x': { orgId: 'org_del_removed' } });
        platform._setDeletionDepsForTests(() => ({
            db: { ...fakeDb, listCollections: async () => { ran.push('db'); return fakeDb.listCollections(); } },
            auth: { async deleteUsers(u) { ran.push('auth'); return { successCount: u.length, failureCount: 0, errors: [] }; } },
            bucket: null
        }));
    });
    after(async () => { await outside(() => db().collection('users').doc(OWNER).delete()); });

    it("only the owner can delete; a company's Super Admin cannot", async () => {
        assert.equal((await del('org_del_removed', { confirm: 'DELETE org_del_removed' }, {})).status, 401);
        assert.equal((await del('org_del_removed', { confirm: 'DELETE org_del_removed' }, as('x', 'Super Admin', 'org_del_removed'))).status, 403);
    });

    it('needs "DELETE <company ID>" typed exactly', async () => {
        for (const confirm of [undefined, 'org_del_removed', 'delete org_del_removed', 'DELETE org_del']) {
            assert.equal((await del('org_del_removed', { confirm })).status, 400, String(confirm));
        }
        assert.deepEqual(ran, [], 'nothing ran');
    });

    it('refuses a company that is not removed first, the original Kylrx companies, the owner\'s own, and unknown ids', async () => {
        assert.equal((await del('org_del_active', { confirm: 'DELETE org_del_active' })).status, 409);
        assert.equal((await del('org_kylrx', { confirm: 'DELETE org_kylrx' })).status, 409);
        assert.equal((await del('org_kylrx_ai', { confirm: 'DELETE org_kylrx_ai' })).status, 409);
        assert.equal((await del('org_owner_house', { confirm: 'DELETE org_owner_house' })).status, 409);
        assert.equal((await del('org_nope', { confirm: 'DELETE org_nope' })).status, 404);
        assert.deepEqual(ran, [], 'nothing ran');
    });

    it('deletes a removed company and records it in the platform audit log', async () => {
        const res = await del('org_del_removed', { confirm: 'DELETE org_del_removed' });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(ran, ['auth', 'db']);
        const rows = await outside(async () => (await db().collection('platform_audit').get()).docs.map(d => d.data()));
        const row = rows.find((r) => r.action === 'COMPANY_DELETED' && r.orgId === 'org_del_removed');
        assert.ok(row, 'audit row');
        assert.equal(row.by, OWNER);
        assert.equal(row.companyName, 'Del Removed');
    });
});

describe('the page', () => {
    const html = fs.readFileSync(path.join(root, 'platform-companies.html'), 'utf8');

    it('checks ownership before showing the form and uses the platform API', () => {
        assert.match(html, /\/api\/platform\/me/);
        assert.match(html, /\/api\/platform\/companies/);
        assert.match(html, /id="ownerArea" class="hidden"/);
    });

    it('writes server values as text, never as HTML', () => {
        const script = html.slice(html.indexOf('<script type="module">'));
        assert.doesNotMatch(script, /innerHTML/);
    });

    it('each company has a ⋮ menu: reset email, disable (or turn back on), remove (or restore)', () => {
        assert.match(html, /<th>Status<\/th>/);
        assert.match(html, /aria-haspopup', 'menu'/);
        for (const label of ['Send password reset email', 'Disable company', 'Turn company back on', 'Remove company', 'Restore company', 'Permanently delete']) {
            assert.match(html, new RegExp(`'${label}'`), label);
        }
        assert.match(html, /\/status'/);
        // removing asks for the company ID to be typed, and sends it to the server
        assert.match(html, /prompt\('Remove /);
        assert.match(html, /body\.confirm = c\.orgId/);
        assert.match(html, /id="removedBox"/);
        // permanent delete asks twice and sends the typed phrase for the server to check again
        assert.match(html, /confirm\('Permanently delete /);
        assert.match(html, /const phrase = 'DELETE ' \+ c\.orgId/);
        assert.match(html, /\/delete', \{ method: 'POST', body: JSON\.stringify\(\{ confirm: phrase \}\)/);
    });

    it('the reset email asks the server first, then Firebase sends it', () => {
        assert.match(html, /\/password-reset'/);
        assert.match(html, /sendPasswordResetEmail\(auth, out\.adminEmail/);
        // the email the page sends to is the one the server returned, not the one in the list
        assert.doesNotMatch(html, /sendPasswordResetEmail\(auth, c\.adminEmail/);
        assert.match(html, /confirm\('Send a password reset email to /);
    });

    it('the Companies link in the sidebar appears only when the server says this is the owner', () => {
        const link = fs.readFileSync(path.join(root, 'kylrx-account-link.js'), 'utf8');
        assert.match(link, /fetch\('\/api\/platform\/me'/);
        assert.match(link, /body\.isOwner === true/);
        assert.match(link, /if \(!\(await isOwner\(\)\)\) return;/);
        assert.match(link, /link\.href = 'platform-companies\.html'/);
        // the owner is never decided in the browser from an email address
        assert.doesNotMatch(link, /info\.kylrxai@gmail\.com['"]\s*[=!]==/);
        assert.doesNotMatch(link, /innerHTML/);
    });

    it('is not indexed by search engines', () => {
        assert.match(html, /<meta name="robots" content="noindex">/);
    });
});
