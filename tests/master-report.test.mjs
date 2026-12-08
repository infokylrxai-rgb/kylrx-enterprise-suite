import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildMasterReport, employmentStatus } = require('../services/master-report.js');

const users = [
    { id: 'u1', employeeId: 'E1', name: 'Asha Rao', email: 'asha@acme.test', role: 'employee', designation: 'Engineer', departmentName: 'Engineering', jobDetails: { businessUnitCode: 'BU-TECH', locationCode: 'LOC-BLR', dateOfJoining: '2024-06-01' }, pan: 'ABCDE1234F' },
    { id: 'u2', employeeId: 'E2', name: 'Bilal Khan', email: 'bilal@acme.test', role: 'employee' },
    { id: 'u3', employeeId: 'E3', name: 'Chen Li', email: 'chen@acme.test', employmentStatus: 'Exited', isActive: false, relievedAt: '2026-10-31' },
    { id: 'sa', name: 'Platform Owner', role: 'Super Admin' }
];
const employees = [{ id: 'emp-x', employeeId: 'E4', name: 'Dev Patel' }];
const finance = { E1: { employeeId: 'E1', banking: { bankName: 'HDFC Bank', accountNumber: '50100234567890', ifsc: 'HDFC0000053' }, statutory: { uanNumber: '100904829102' } } };
const salaries = [
    { employeeId: 'E1', effectiveFrom: '2025-04-01', structureName: 'FY25', annualCtc: 1000000 },
    { employeeId: 'E1', effectiveFrom: '2026-04-01', structureName: 'FY26', annualCtc: 1200000 }
];
const exits = [{ employeeId: 'u2', status: 'Notice Period', lwd: '2026-12-31', type: 'Resignation', createdAt: '2026-12-01T00:00:00Z' }];

test('one row per employee with master, job and finance details', () => {
    const { rows, counts } = buildMasterReport({ users, employees, finance, salaries, exits, today: '2026-12-07' });
    assert.deepEqual(rows.map(r => r.master.name), ['Asha Rao', 'Bilal Khan', 'Chen Li', 'Dev Patel']);
    const asha = rows[0];
    assert.equal(asha.job.businessUnit, 'BU-TECH');
    assert.equal(asha.job.dateOfJoining, '2024-06-01');
    assert.equal(asha.finance.bankName, 'HDFC Bank');
    assert.equal(asha.finance.account, '50100234567890', 'admins and HR see the full account number');
    assert.equal(asha.finance.pan, 'ABCDE1234F');
    assert.equal(asha.finance.salaryStructure, 'FY26');
    assert.equal(asha.finance.annualCtc, 1200000);
    assert.deepEqual(counts, { All: 4, Active: 2, Resigned: 1, Exited: 1 });
});

test('status: an open exit is Resigned, a finalised or inactive one is Exited', () => {
    assert.equal(employmentStatus({}, { status: 'Clearance Pending' }), 'Resigned');
    assert.equal(employmentStatus({}, { status: 'Closed' }), 'Exited');
    assert.equal(employmentStatus({ isActive: false }), 'Exited');
    assert.equal(employmentStatus({ status: 'Serving Notice' }), 'Resigned');
    assert.equal(employmentStatus({ status: 'active' }), 'Active');
    const { rows } = buildMasterReport({ users, exits, today: '2026-12-07' });
    const bilal = rows.find(r => r.master.employeeId === 'E2');
    assert.equal(bilal.job.lastWorkingDay, '2026-12-31');
    assert.equal(bilal.job.resignationDate, '2026-12-01');
});

test('Aadhaar: full number for admin/HR, last 4 for everyone else', () => {
    const withLast4 = [{ ...users[0], aadhaarLast4: '0123' }];
    const identity = { u1: '234567890123' };
    const full = buildMasterReport({ users: withLast4, identity, today: '2026-12-07', maskIdentifiers: false }).rows[0];
    assert.equal(full.finance.aadhaar, '2345 6789 0123');
    const masked = buildMasterReport({ users: withLast4, identity, today: '2026-12-07', maskIdentifiers: true }).rows[0];
    assert.equal(masked.finance.aadhaar, '•••• •••• 0123');
    assert.ok(!JSON.stringify(masked).includes('234567890123'));
    assert.equal(buildMasterReport({ users: withLast4, today: '2026-12-07' }).rows[0].finance.aadhaar, '•••• •••• 0123', 'no full number on file: last 4');
    assert.equal(buildMasterReport({ users, today: '2026-12-07' }).rows[0].finance.aadhaar, '');
});

test('the full Aadhaar number lives only in the server-only store, written and read by admin/HR through the server', async () => {
    const app = fs.readFileSync(new URL('../admin-app.js', import.meta.url), 'utf8');
    assert.ok(!app.includes("'employee_identity'"), 'the browser never touches the store directly');
    assert.ok(app.includes('delete data.aadhaarNumber;'), 'the employee record does not get the full number');
    assert.ok(app.includes('data.aadhaarLast4 = aadhaarDigits.slice(-4)'));
    assert.ok(app.includes('if (aadhaarDigits) await saveAadhaar(editId, aadhaarDigits);'));
    assert.ok(app.includes('if (aadhaarDigits) await saveAadhaar(employeeId, aadhaarDigits);'));
    const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.match(rules, /match \/employee_identity\/\{empId\} \{\s*allow read, write: if false;/);
    assert.match(rules, /function isExplicitSubCollection\(name\) \{\s*return name in \[[^\]]*'employee_identity'[^\]]*\]/, 'kept out of the org-wide catch-all');
    const route = fs.readFileSync(new URL('../routes/identity.js', import.meta.url), 'utf8');
    assert.ok(route.includes('if (seesFullIdentifiers(req.user)) return next();'));
    assert.ok(route.includes("recordAudit(req, 'AADHAAR_VIEWED'"));
    assert.ok(route.includes("recordAudit(req, 'AADHAAR_SAVED'"));
    assert.match(fs.readFileSync(new URL('../routes/reports.js', import.meta.url), 'utf8'), /if \(seesFullIdentifiers\(req\.user\)\) \{\s*const idSnap = await orgRef\.collection\('employee_identity'\)/);
    assert.ok(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8').includes('app.use("/api/identity", identityRoutes)'));
    const { isValidAadhaar } = require('../routes/identity.js');
    assert.ok(isValidAadhaar('234567890123'));
    assert.ok(!isValidAadhaar('134567890123') && !isValidAadhaar('2345678901'));
});

test('masked for anyone who is not admin or HR (e.g. an auditor)', () => {
    const { rows } = buildMasterReport({ users, finance, today: '2026-12-07', maskIdentifiers: true });
    assert.equal(rows[0].finance.account, '•••• 7890');
    assert.equal(rows[0].finance.pan, 'AB•••••34F');
    assert.ok(!JSON.stringify(rows).includes('50100234567890'));
});

test('the route masks only for roles outside admin/HR', async () => {
    const src = fs.readFileSync(new URL('../routes/reports.js', import.meta.url), 'utf8');
    assert.ok(src.includes('maskIdentifiers: !seesFullIdentifiers(req.user)'));
    const { seesFullIdentifiers } = (await import('../middleware/authMiddleware.js')).default;
    for (const role of ['Super Admin', 'super_admin', 'Admin', 'hr_admin', 'HRMS', 'hr_payroll']) assert.ok(seesFullIdentifiers({ role }), role);
    for (const role of ['auditor', 'manager', 'employee', '']) assert.ok(!seesFullIdentifiers({ role }), role);
});

test('the CSV keeps long numbers as text so Excel does not round them', () => {
    const js = fs.readFileSync(new URL('../admin-master-report.js', import.meta.url), 'utf8');
    assert.ok(js.includes('if (/^\\d{9,}$/.test(s)) return `"=""${s}"""`;'));
});

test('the route is admin/HR only, org-scoped, and mounted', () => {
    const src = fs.readFileSync(new URL('../routes/reports.js', import.meta.url), 'utf8');
    assert.match(src, /router\.use\(verifyToken\)/);
    assert.match(src, /router\.use\(requireOrg\)/);
    assert.match(src, /router\.get\('\/master', authorize\(ADMIN_HR_ROLES\)/);
    const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(server, /app\.use\("\/api\/reports", reportsRoutes\)/);
});

test('the Master Report Centre page is linked from the admin sidebar and loads its script', () => {
    const page = fs.readFileSync(new URL('../admin-master-report.html', import.meta.url), 'utf8');
    assert.match(page, /<script type="module" src="admin-master-report\.js"><\/script>/);
    for (const s of ['All', 'Active', 'Resigned', 'Exited']) assert.match(page, new RegExp(`data-status="${s}"`));
    for (const s of ['master', 'job', 'finance']) assert.match(page, new RegExp(`data-section="${s}"`));
    const dash = fs.readFileSync(new URL('../admin-dashboard.html', import.meta.url), 'utf8');
    assert.match(dash, /href="admin-master-report\.html"/);
});
