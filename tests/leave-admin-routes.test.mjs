/**
 * Leave & holiday administration (/api/leave-admin), run against the real server on the
 * in-memory store: working days skip week-offs and holidays, approval deducts the right
 * balance once, a short balance is refused, and one company never touches another's leave.
 */
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';

// No mail leaves a test run, whatever .env holds
process.env.KYLRX_LOCAL_DB = process.env.KYLRX_LOCAL_DB || '1';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.RESEND_API_KEY = '';

const require = createRequire(import.meta.url);
const A = 'org_leave_a';
const B = 'org_leave_b';

let server;
let baseUrl;
let db;

const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '10m' });
const as = (orgId, role = 'Super Admin', id = `admin_${orgId}`) => ({ Authorization: `Bearer ${token({ id, role, orgId })}` });
const call = async (method, path, headers, body) => {
    const res = await fetch(`${baseUrl}/api/leave-admin${path}`, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};
const doc = async (col, id) => (await db.collection(col).doc(id).get()).data();
const notificationsFor = async (uid) => {
    const snap = await db.collection('notifications').where('targetUid', '==', uid).get();
    return snap.docs.map(d => d.data());
};

before(async () => {
    const { default: serverModule } = await import('../server.js');
    const admin = require('firebase-admin');
    assert.equal(admin.apps.length, 0, 'must run on the in-memory store, never a real Firebase project');
    await serverModule.dynamicRoutesLoaded;
    ({ db } = require('../config/firebase'));

    const seed = (col, id, data) => db.collection(col).doc(id).set(data);
    await seed('users', 'la_asha', { orgId: A, name: 'Asha', role: 'employee', leaveBalances: { paid: 12, sick: 4, comp: 2 } });
    await seed('users', 'la_bala', { orgId: A, name: 'Bala', role: 'employee', leaveBalances: { paid: 1, sick: 0, comp: 0 } });
    await seed('users', 'lb_cara', { orgId: B, name: 'Cara', role: 'employee' });
    // Mon 4 Jan 2027 - Fri 8 Jan 2027, with a holiday on Wed 6 Jan: 4 working days
    await seed('holidays', 'la_h1', { orgId: A, name: 'Founders Day', date: '2027-01-06', type: 'Regional' });
    await seed('leave_requests', 'la_r1', { orgId: A, uid: 'la_asha', type: 'Earned Leave', startDate: '2027-01-04', endDate: '2027-01-08', status: 'Pending', createdAt: new Date() });
    // Fri 8 - Mon 11 Jan: the weekend between is not counted
    await seed('leave_requests', 'la_r2', { orgId: A, uid: 'la_bala', type: 'Casual Leave', startDate: '2027-01-08', endDate: '2027-01-11', status: 'Pending', createdAt: new Date() });
    await seed('leave_requests', 'la_r3', { orgId: A, uid: 'la_asha', type: 'Work From Home', startDate: '2027-01-12', endDate: '2027-01-12', status: 'Pending', createdAt: new Date() });
    await seed('leave_requests', 'la_r4', { orgId: A, uid: 'la_asha', type: 'Sick Leave', startDate: '2027-01-13', endDate: '2027-01-13', status: 'Pending', createdAt: new Date() });
    await seed('leave_requests', 'lb_r1', { orgId: B, uid: 'lb_cara', type: 'Earned Leave', startDate: '2027-01-04', endDate: '2027-01-04', status: 'Pending', createdAt: new Date() });

    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('leave overview', () => {
    it('counts working days without week-offs or holidays, and shows only this company', async () => {
        const { status, body } = await call('GET', '/overview?today=2027-01-04', as(A));
        assert.equal(status, 200);
        const days = Object.fromEntries(body.data.pending.map(r => [r.id, r.days]));
        assert.equal(days.la_r1, 4, 'Mon-Fri less the Wednesday holiday');
        assert.equal(days.la_r2, 2, 'Fri and Mon; the weekend is not leave');
        assert.ok(!('lb_r1' in days), "another company's request is not listed");
        assert.equal(body.data.weeklyOff, 'sat-sun', 'default week-off');
        assert.equal(body.data.stats.pendingApprovals, 4);
        assert.deepEqual(body.data.holidays.map(h => h.date), ['2027-01-06']);
    });

    it('shows the built-in leave types until the company saves its own', async () => {
        const { body } = await call('GET', '/overview', as(B));
        assert.deepEqual(body.data.leaveTypes.map(t => t.name), ['Casual Leave', 'Earned Leave', 'Maternity', 'Sick Leave']);
        assert.ok(body.data.leaveTypes.every(t => t.isDefault));
    });
});

describe('approving and rejecting leave', () => {
    it('approval deducts the working days from the right balance and tells the employee', async () => {
        const { status, body } = await call('POST', '/requests/la_r1/decision', as(A), { action: 'approve' });
        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.data.leaveDays, 4);
        assert.deepEqual(body.data.balanceDeducted, { paid: 4 });
        assert.equal((await doc('users', 'la_asha')).leaveBalances.paid, 8);
        assert.equal((await doc('leave_requests', 'la_r1')).status, 'Approved');
        const note = (await notificationsFor('la_asha')).find(n => n.title === 'Leave Approved');
        assert.ok(note && /2027-01-04 to 2027-01-08/.test(note.message));
    });

    it('a request cannot be decided twice, so a balance is never deducted twice', async () => {
        const { status } = await call('POST', '/requests/la_r1/decision', as(A), { action: 'approve' });
        assert.equal(status, 409);
        assert.equal((await doc('users', 'la_asha')).leaveBalances.paid, 8);
    });

    it('refuses approval when the balance is short, and changes nothing', async () => {
        const { status, body } = await call('POST', '/requests/la_r2/decision', as(A), { action: 'approve' });
        assert.equal(status, 409);
        assert.match(body.message, /Not enough paid leave: 2 working day\(s\) requested, 1 left/);
        assert.equal((await doc('leave_requests', 'la_r2')).status, 'Pending');
        assert.equal((await doc('users', 'la_bala')).leaveBalances.paid, 1);
    });

    it('rejection keeps the balance and passes the reason to the employee', async () => {
        const { status } = await call('POST', '/requests/la_r2/decision', as(A), { action: 'reject', comment: 'Release week' });
        assert.equal(status, 200);
        assert.equal((await doc('users', 'la_bala')).leaveBalances.paid, 1);
        const note = (await notificationsFor('la_bala')).find(n => n.title === 'Leave Rejected');
        assert.match(note.message, /"Release week"/);
    });

    it('work from home is approved without touching any balance; sick leave uses the sick balance', async () => {
        const wfh = await call('POST', '/requests/la_r3/decision', as(A), { action: 'approve' });
        assert.equal(wfh.body.data.balanceDeducted, null);
        const sick = await call('POST', '/requests/la_r4/decision', as(A), { action: 'approve' });
        assert.deepEqual(sick.body.data.balanceDeducted, { sick: 1 });
        const balances = (await doc('users', 'la_asha')).leaveBalances;
        assert.deepEqual([balances.paid, balances.sick], [8, 3]);
    });

    it("one company cannot decide another company's leave", async () => {
        const { status } = await call('POST', '/requests/lb_r1/decision', as(A), { action: 'approve' });
        assert.equal(status, 404);
        assert.equal((await doc('leave_requests', 'lb_r1')).status, 'Pending');
    });

    it('an unknown action and an employee caller are both refused', async () => {
        assert.equal((await call('POST', '/requests/lb_r1/decision', as(B), { action: 'maybe' })).status, 400);
        assert.equal((await call('POST', '/requests/lb_r1/decision', as(B, 'employee', 'lb_cara'), { action: 'approve' })).status, 403);
    });
});

describe('holidays, leave types, policies and week-offs', () => {
    it('a holiday needs a real date, and the same date is updated rather than added twice', async () => {
        assert.equal((await call('POST', '/holidays', as(B), { name: 'Bad', date: '2027-13-45' })).status, 400);
        assert.equal((await call('POST', '/holidays', as(B), { name: 'Pongal', date: '2027-01-15' })).status, 201);
        assert.equal((await call('POST', '/holidays', as(B), { name: 'Pongal (Thai)', date: '2027-01-15', type: 'Optional' })).status, 201);
        const { body } = await call('GET', '/overview', as(B));
        assert.deepEqual(body.data.holidays.map(h => [h.name, h.type]), [['Pongal (Thai)', 'Optional']]);
    });

    it('editing a holiday onto a taken date is refused', async () => {
        await call('POST', '/holidays', as(B), { name: 'Republic Day', date: '2027-01-26' });
        const list = (await call('GET', '/overview', as(B))).body.data.holidays;
        const republic = list.find(h => h.date === '2027-01-26');
        const res = await call('PUT', `/holidays/${republic.id}`, as(B), { name: 'Republic Day', date: '2027-01-15' });
        assert.equal(res.status, 409);
    });

    it('a new leave type keeps the built-in ones, and a duplicate name is refused', async () => {
        assert.equal((await call('POST', '/leave-types', as(B), { name: 'Study Leave', accrualRate: 0.5 })).status, 201);
        const names = (await call('GET', '/overview', as(B))).body.data.leaveTypes.map(t => t.name);
        assert.deepEqual(names, ['Casual Leave', 'Earned Leave', 'Maternity', 'Sick Leave', 'Study Leave']);
        assert.equal((await call('POST', '/leave-types', as(B), { name: 'study leave' })).status, 409);
        assert.equal((await call('POST', '/leave-types', as(B), { name: 'Odd', accrualRate: -1 })).status, 400);
    });

    it('a policy needs a title and an annual limit of 0-366 days', async () => {
        assert.equal((await call('POST', '/policies', as(B), { limit: 10 })).status, 400);
        assert.equal((await call('POST', '/policies', as(B), { title: 'Too long', limit: 400 })).status, 400);
        assert.equal((await call('POST', '/policies', as(B), { title: 'Standard', limit: 24 })).status, 201);
    });

    it("the week-off changes how days are counted, and only for that company", async () => {
        assert.equal((await call('PUT', '/weekly-off', as(B), { value: 'every-day' })).status, 400);
        assert.equal((await call('PUT', '/weekly-off', as(B), { value: 'sun' })).status, 200);
        await db.collection('leave_requests').doc('lb_r2').set({ orgId: B, uid: 'lb_cara', type: 'Casual Leave', startDate: '2027-01-08', endDate: '2027-01-11', status: 'Pending', createdAt: new Date() });
        const b = await call('GET', '/overview', as(B));
        assert.equal(b.body.data.pending.find(r => r.id === 'lb_r2').days, 3, 'Fri, Sat and Mon when only Sunday is off');
        assert.equal((await call('GET', '/overview', as(A))).body.data.weeklyOff, 'sat-sun');
    });
});
