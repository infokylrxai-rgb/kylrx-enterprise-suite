/**
 * Adding, editing and deleting employees (POST/PUT/DELETE /api/admin/employees) must never
 * reach a login outside the admin's own company, and adding someone who already has a login
 * must not quietly replace their password.
 *
 * Before: adding an employee whose email already had a login reset that login's password and
 * rewrote its role and company to the admin's, whoever it belonged to. An admin adding
 * themselves lost their password and Super Admin; typing another company's admin's email
 * moved them into yours. Edit and delete took any id from the URL and changed the password of,
 * or deleted, that login in any company. Edit also stored the new password in plain text.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-32-characters-long!!';

const require = createRequire(import.meta.url);
const ORG = 'org_customer';

const S = {};
function reset() {
    S.profiles = {};   // uid -> profile
    S.logins = {};     // uid -> { uid, email, customClaims, password }
    S.log = [];
    S.nextUid = 1;
}
const byEmail = (email) => Object.values(S.logins).find(u => u.email === email);
const notFound = () => Object.assign(new Error('no user'), { code: 'auth/user-not-found' });

const ref = (col, id) => ({
    id,
    async get() { const d = col === 'users' ? S.profiles[id] : undefined; return { exists: Boolean(d), data: () => d }; },
    async set(data) { if (col === 'users') S.profiles[id] = { ...data }; S.log.push(['set', col, id]); },
    async update(data) { if (col === 'users') S.profiles[id] = { ...S.profiles[id], ...data }; S.log.push(['update', col, id, data]); },
    async delete() { if (col === 'users') delete S.profiles[id]; S.log.push(['delete', col, id]); }
});
const mockDb = { collection: (col) => ({ doc: (id) => ref(col, id) }) };
const mockAdmin = {
    apps: [{}],
    firestore: { FieldValue: { serverTimestamp: () => 'TS' } },
    auth: () => ({
        async createUser({ email, password, displayName }) {
            if (byEmail(email)) throw Object.assign(new Error('The email address is already in use by another account.'), { code: 'auth/email-already-exists' });
            const uid = 'new-' + (S.nextUid++);
            S.logins[uid] = { uid, email, password, displayName, customClaims: {} };
            S.log.push(['createUser', uid]);
            return S.logins[uid];
        },
        async getUserByEmail(email) { const u = byEmail(email); if (!u) throw notFound(); return u; },
        async getUser(uid) { const u = S.logins[uid]; if (!u) throw notFound(); return u; },
        async updateUser(uid, data) { Object.assign(S.logins[uid], data); S.log.push(['updateUser', uid, Object.keys(data)]); },
        async setCustomUserClaims(uid, claims) { S.logins[uid].customClaims = claims; S.log.push(['claims', uid, claims]); },
        async deleteUser(uid) { delete S.logins[uid]; S.log.push(['deleteUser', uid]); }
    })
};
mockAdmin.firestore.FieldValue = { serverTimestamp: () => 'TS' };

const fb = require.resolve('../config/firebase');
require.cache[fb] = { id: fb, filename: fb, loaded: true, exports: { admin: mockAdmin, db: mockDb, rawCollection: (c) => mockDb.collection(c) } };
const em = require.resolve('../utils/email');
require.cache[em] = { id: em, filename: em, loaded: true, exports: { sendEmail: async () => {} } };

const ctrl = require('../controllers/adminController.js');

const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const admin = { id: 'admin-1', orgId: ORG, role: 'Super Admin' };
async function run(fn, { params = {}, body = {}, user = admin } = {}) {
    const r = res();
    let passed = null;
    await ctrl[fn]({ params, body, user }, r, (e) => { passed = e; });
    if (passed) throw passed;
    return r;
}
const login = (uid, email, orgId, extra = {}) => {
    S.logins[uid] = { uid, email, password: 'their-own-password', customClaims: orgId ? { orgId, role: 'super_admin' } : {} };
    if (extra.profile !== false) S.profiles[uid] = { email, orgId: orgId || undefined, role: 'super_admin', ...(extra.profile || {}) };
};

beforeEach(reset);

describe('adding an employee whose email already has a login', () => {
    const add = (email) => run('createEmployee', { body: { name: 'Someone', email, departmentId: 'ENG', role: 'employee' } });

    it("someone in your own company (e.g. adding yourself): refused, password and Super Admin untouched", async () => {
        login('admin-1', 'boss@customer.test', ORG);
        const r = await add('boss@customer.test');
        assert.equal(r.statusCode, 409);
        assert.equal(r.body.code, 'email-in-your-company');
        assert.match(r.body.message, /Send invite/);
        assert.equal(S.logins['admin-1'].password, 'their-own-password');
        assert.deepEqual(S.logins['admin-1'].customClaims, { orgId: ORG, role: 'super_admin' });
        assert.equal(S.profiles['admin-1'].role, 'super_admin');
        assert.ok(!S.log.some(([op]) => ['updateUser', 'claims', 'set'].includes(op)), JSON.stringify(S.log));
    });

    it("another company's admin: refused without saying which company, and nothing about them changes", async () => {
        login('other-1', 'admin@bosco.test', 'org_bosco');
        const r = await add('admin@bosco.test');
        assert.equal(r.statusCode, 409);
        assert.equal(r.body.code, 'email-in-other-company');
        assert.doesNotMatch(r.body.message, /org_bosco/);
        assert.equal(S.logins['other-1'].password, 'their-own-password');
        assert.equal(S.logins['other-1'].customClaims.orgId, 'org_bosco');
        assert.equal(S.profiles['other-1'].orgId, 'org_bosco');
    });

    it('a login known only by an older profile with no company recorded counts as taken', async () => {
        login('legacy-1', 'old@kylrx.test', null, { profile: { name: 'Old record' } });
        delete S.profiles['legacy-1'].orgId;
        const r = await add('old@kylrx.test');
        assert.equal(r.statusCode, 409);
        assert.equal(S.logins['legacy-1'].password, 'their-own-password');
    });

    it('a login that belongs to no company is taken on, with a new password, into your company', async () => {
        login('free-1', 'new@customer.test', null, { profile: false });
        const r = await add('new@customer.test');
        assert.equal(r.statusCode, 201, JSON.stringify(r.body));
        assert.notEqual(S.logins['free-1'].password, 'their-own-password');
        assert.equal(S.logins['free-1'].customClaims.orgId, ORG);
    });

    it('a new email still creates a login as before', async () => {
        const r = await add('fresh@customer.test');
        assert.equal(r.statusCode, 201);
        assert.equal(S.logins['new-1'].customClaims.orgId, ORG);
    });
});

describe('editing an employee', () => {
    it("another company's login: 404, password and profile untouched", async () => {
        login('other-1', 'admin@bosco.test', 'org_bosco');
        const r = await run('updateEmployee', { params: { id: 'other-1' }, body: { password: 'Hijacked1!', name: 'Pwned' } });
        assert.equal(r.statusCode, 404);
        assert.equal(S.logins['other-1'].password, 'their-own-password');
        assert.equal(S.profiles['other-1'].name, undefined);
    });

    it('an id with no login and no profile: 404', async () => {
        assert.equal((await run('updateEmployee', { params: { id: 'nobody' }, body: { name: 'X' } })).statusCode, 404);
    });

    it('in your own company: saved, but the password is never stored and company or role cannot be changed here', async () => {
        login('emp-1', 'emp@customer.test', ORG, { profile: { role: 'employee' } });
        S.logins['emp-1'].customClaims.role = 'employee';
        const r = await run('updateEmployee', { params: { id: 'emp-1' }, body: { name: 'Asha', password: 'NewPass123!', orgId: 'org_bosco', role: 'Super Admin', superAdmin: true } });
        assert.equal(r.statusCode, 200);
        assert.equal(S.logins['emp-1'].password, 'NewPass123!');
        const p = S.profiles['emp-1'];
        assert.equal(p.name, 'Asha');
        assert.equal(p.orgId, ORG);
        assert.equal(p.role, 'employee');
        assert.equal(p.superAdmin, undefined);
        assert.equal(p.tempPassword, undefined);
        assert.equal(p.password, undefined);
    });
});

describe('deleting an employee', () => {
    it("another company's login: 404, and it still exists", async () => {
        login('other-1', 'admin@bosco.test', 'org_bosco');
        const r = await run('deleteEmployee', { params: { id: 'other-1' } });
        assert.equal(r.statusCode, 404);
        assert.ok(S.logins['other-1']);
        assert.ok(S.profiles['other-1']);
    });

    it('your own account: refused', async () => {
        login('admin-1', 'boss@customer.test', ORG);
        assert.equal((await run('deleteEmployee', { params: { id: 'admin-1' } })).statusCode, 400);
        assert.ok(S.logins['admin-1']);
    });

    it('someone in your company: deleted', async () => {
        login('emp-1', 'emp@customer.test', ORG);
        const r = await run('deleteEmployee', { params: { id: 'emp-1' } });
        assert.equal(r.statusCode, 200);
        assert.equal(S.logins['emp-1'], undefined);
        assert.equal(S.profiles['emp-1'], undefined);
    });
});
