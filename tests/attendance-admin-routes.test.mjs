/**
 * Attendance administration (/api/attendance-admin), run against the real server on the
 * in-memory store: manual entries land in the daily log at the right instant, corrections
 * (regularizations) are decided once, overnight hours are counted correctly, shifts parse
 * typed timings, and one company never reaches another's people or records.
 */
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';

// No mail leaves a test run (a decided correction emails the employee when SMTP is set)
process.env.KYLRX_LOCAL_DB = process.env.KYLRX_LOCAL_DB || '1';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.RESEND_API_KEY = '';

const require = createRequire(import.meta.url);
const A = 'org_att_a';
const B = 'org_att_b';

let server;
let baseUrl;
let db;

const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '10m' });
const as = (orgId, role = 'Super Admin', id = `admin_${orgId}`) => ({ Authorization: `Bearer ${token({ id, role, orgId })}` });
const call = async (method, path, headers, body) => {
    const res = await fetch(`${baseUrl}/api/attendance-admin${path}`, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};
const doc = async (col, id) => (await db.collection(col).doc(id).get()).data();
const iso = (v) => (v instanceof Date ? v : new Date(v)).toISOString();
const notificationsFor = async (uid) =>
    (await db.collection('notifications').where('targetUid', '==', uid).get()).docs.map(d => d.data());

before(async () => {
    const { default: serverModule } = await import('../server.js');
    const admin = require('firebase-admin');
    assert.equal(admin.apps.length, 0, 'must run on the in-memory store, never a real Firebase project');
    await serverModule.dynamicRoutesLoaded;
    ({ db } = require('../config/firebase'));

    const seed = (col, id, data) => db.collection(col).doc(id).set(data);
    await seed('users', 'aa_dev', { orgId: A, name: 'Dev Rao', role: 'employee', departmentName: 'Support' });
    await seed('users', 'aa_old', { orgId: A, name: 'Old Hand', role: 'employee', employmentStatus: 'Exited' });
    await seed('users', 'ab_eve', { orgId: B, name: 'Eve Bose', role: 'employee' });

    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('attendance overview', () => {
    it("lists only this company's people, marks leavers inactive, and offers the built-in shifts", async () => {
        const { status, body } = await call('GET', '/overview', as(A));
        assert.equal(status, 200);
        assert.deepEqual(body.data.employees.map(e => [e.name, e.active]), [['Dev Rao', true], ['Old Hand', false]]);
        assert.deepEqual(body.data.shifts.map(s => s.time), ['09:00 - 18:00', '14:00 - 23:00', '22:00 - 06:00']);
    });

    it('is for admins and HR only', async () => {
        assert.equal((await call('GET', '/overview', as(A, 'employee', 'aa_dev'))).status, 403);
    });
});

describe('manual attendance entries', () => {
    it('a late entry is recorded and written to the daily log at the browser-local time', async () => {
        const { status, body } = await call('POST', '/records', as(A), {
            employeeId: 'aa_dev', date: '2027-01-04', punchIn: '09:40', punchOut: '18:30',
            status: 'late', lateMinutes: 40, totalHoursWorked: 8.83, tzOffsetMinutes: -330
        });
        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.data.attendanceId, 'ATT-20270104-aa_dev');
        assert.equal(body.data.isLate, true);
        assert.equal(body.data.totalHoursWorked, 8.8);
        const log = await doc('attendance', 'aa_dev_2027-01-04');
        assert.equal(log.status, 'Late');
        assert.equal(iso(log.punchIn), '2027-01-04T04:10:00.000Z', '09:40 in India is 04:10 UTC');
        assert.equal(log.isManualOverride, true);
    });

    it('reads 12-hour times, and an absence carries no times or hours', async () => {
        const pm = await call('POST', '/records', as(A), { employeeId: 'aa_dev', date: '2027-01-05', punchIn: '9:05 PM', status: 'PRESENT' });
        assert.equal(pm.body.data.punchIn, '21:05');
        const absent = await call('POST', '/records', as(A), { employeeId: 'aa_dev', date: '2027-01-06', status: 'ABSENT', totalHoursWorked: 9 });
        assert.equal(absent.status, 200);
        assert.deepEqual([absent.body.data.punchIn, absent.body.data.totalHoursWorked], ['--:--', 0]);
        assert.equal((await doc('attendance', 'aa_dev_2027-01-06')).punchIn, null);
    });

    it('refuses a bad date, status or time', async () => {
        assert.equal((await call('POST', '/records', as(A), { employeeId: 'aa_dev', date: '04-01-2027', punchIn: '09:00' })).status, 400);
        assert.equal((await call('POST', '/records', as(A), { employeeId: 'aa_dev', date: '2027-01-07', punchIn: '09:00', status: 'HOLIDAY' })).status, 400);
        assert.equal((await call('POST', '/records', as(A), { employeeId: 'aa_dev', date: '2027-01-07', punchIn: '25:00' })).status, 400);
    });

    it("cannot record attendance for another company's employee", async () => {
        const res = await call('POST', '/records', as(A), { employeeId: 'ab_eve', date: '2027-01-04', punchIn: '09:00' });
        assert.equal(res.status, 404);
        assert.equal((await doc('attendance', 'ab_eve_2027-01-04')) ?? null, null, 'nothing written');
    });
});

describe('attendance corrections (regularizations)', () => {
    let overnightId;

    it('needs a reason and a valid time', async () => {
        assert.equal((await call('POST', '/regularizations', as(A), { employeeId: 'aa_dev', date: '2027-01-08', correctedTime: '22:00' })).status, 400);
        assert.equal((await call('POST', '/regularizations', as(A), { employeeId: 'aa_dev', date: '2027-01-08', correctedTime: 'late', reason: 'x' })).status, 400);
    });

    it('raising one creates a pending request and tells the employee', async () => {
        const { status, body } = await call('POST', '/regularizations', as(A), {
            employeeId: 'aa_dev', date: '2027-01-08', correctedTime: '22:00', correctedPunchOut: '06:00', reason: 'Night release, badge failed'
        });
        assert.equal(status, 201);
        assert.equal(body.data.status, 'Pending');
        overnightId = body.data.id;
        assert.ok((await notificationsFor('aa_dev')).some(n => n.title === 'Attendance Regularization'));
    });

    it('approving an overnight correction counts 8 hours and ends on the next day', async () => {
        const { status, body } = await call('POST', `/regularizations/${overnightId}/decision`, as(A), { action: 'approve', tzOffsetMinutes: 0 });
        assert.equal(status, 200, JSON.stringify(body));
        const log = await doc('attendance', 'aa_dev_2027-01-08');
        assert.equal(log.durationHours, 8);
        assert.equal(iso(log.punchOut), '2027-01-09T06:00:00.000Z');
        assert.equal(log.regularized, true);
        const reg = await doc('attendance_regularizations', overnightId);
        assert.equal(reg.status, 'Approved');
        assert.deepEqual(reg.history.map(h => h.event), ['Requested', 'Approved']);
        assert.ok((await notificationsFor('aa_dev')).some(n => n.title === 'Regularization Approved'));
    });

    it('a decided request cannot be decided again, and another company cannot decide it', async () => {
        assert.equal((await call('POST', `/regularizations/${overnightId}/decision`, as(A), { action: 'reject' })).status, 409);
        assert.equal((await call('POST', `/regularizations/${overnightId}/decision`, as(B), { action: 'reject' })).status, 404);
    });

    it('a rejection keeps the reason and leaves the attendance as it was', async () => {
        const raised = await call('POST', '/regularizations', as(A), { employeeId: 'aa_dev', date: '2027-01-11', correctedTime: '09:00', reason: 'Forgot to punch' });
        const res = await call('POST', `/regularizations/${raised.body.data.id}/decision`, as(A), { action: 'reject', comment: 'No manager confirmation' });
        assert.equal(res.status, 200);
        assert.equal((await doc('attendance_regularizations', raised.body.data.id)).rejectionComment, 'No manager confirmation');
        assert.equal((await doc('attendance', 'aa_dev_2027-01-11')) ?? null, null, 'nothing written');
    });
});

describe('shifts', () => {
    it('reads a timing typed into one field, and refuses an unreadable one', async () => {
        const ok = await call('POST', '/shifts', as(A), { name: 'Early', time: '7:00 AM - 3:00 PM' });
        assert.equal(ok.status, 201);
        assert.deepEqual([ok.body.data.startTime, ok.body.data.endTime], ['07:00', '15:00']);
        assert.equal((await call('POST', '/shifts', as(A), { name: 'Odd', time: 'mornings' })).status, 400);
        const { body } = await call('GET', '/overview', as(A));
        assert.deepEqual(body.data.shifts.map(s => s.name), ['Early'], 'the company list replaces the built-in one');
    });

    it("built-in shifts cannot be deleted, and nor can another company's", async () => {
        assert.equal((await call('DELETE', '/shifts/default_general', as(A))).status, 400);
        const early = (await call('GET', '/overview', as(A))).body.data.shifts[0];
        assert.equal((await call('DELETE', `/shifts/${early.id}`, as(B))).status, 404);
        assert.equal((await call('DELETE', `/shifts/${early.id}`, as(A))).status, 200);
    });
});
