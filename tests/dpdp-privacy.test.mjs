// DPDP Act 2023: data minimisation (directory), rights (requests, my-data), retention/erasure,
// breach clock, redacted server logs and audited downloads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const P = require('../services/privacy.js');

test('the people directory hands out only name, work email, role, designation, department and manager', () => {
    const { toEntry } = require('../routes/directory.js');
    const entry = toEntry({ id: 'u1', name: 'Asha', email: 'asha@acme.test', role: 'employee', designation: 'Engineer', department: 'Eng', pan: 'ABCDE1234F', phone: '9876543210', salary: 100, bankDetails: { accountNumber: '1' }, address: 'x', managerId: 'm1' });
    assert.deepEqual(Object.keys(entry).sort(), ['department', 'departmentId', 'designation', 'email', 'id', 'managerId', 'name', 'role']);
    assert.ok(!JSON.stringify(entry).includes('ABCDE1234F'));
    assert.match(read('server.js'), /app\.use\("\/api\/directory", directoryRoutes\)/);
});

test('employee pages get colleagues from the directory, not from their Firestore records', () => {
    const dash = read('employee-dashboard.html');
    const msg = read('employee-message.html');
    assert.ok(!/collection\(db, 'users'\), whereMyOrg\(\)/.test(dash), 'dashboard must not query all users');
    assert.ok(!dash.includes("getDoc(doc(db, 'users', currentUser.managerId))"));
    assert.ok(!/collection\(db, 'users'\), whereMyOrg\(\), limit/.test(msg));
    assert.ok(dash.includes("fetch('/api/directory"));
    assert.ok(msg.includes("fetch('/api/directory')"));
    assert.match(read('login.js'), /where\("email", "==", \(auth\.currentUser && auth\.currentUser\.email\)/);
});

test('rules: colleagues cannot read profiles, finance, pay structures or payroll profiles; privacy stores are server-only', () => {
    const rules = read('firestore.rules');
    assert.match(rules, /\(tenantRead\(\) && \(isStaff\(\) \|\| isAuditor\(\)\)\)/);
    assert.match(rules, /match \/employee_finance\/\{docId\}/);
    assert.match(rules, /match \/salary_structures\/\{docId\}/);
    assert.match(rules, /match \/payroll_profiles\/\{profileId\}/);
    assert.match(rules, /match \/privacy_requests\/\{id\} \{ allow read, write: if false; \}/);
    assert.match(rules, /match \/privacy_incidents\/\{id\} \{ allow read, write: if false; \}/);
    assert.match(rules, /'employee_finance', 'salary_structures'\s*\]/);
    assert.match(rules, /'payroll_profiles', 'privacy_requests', 'privacy_incidents'(, 'user_tours')?\s*\]/);
});

test('server logs are scrubbed of Aadhaar, PAN, account and phone numbers, emails and tokens', () => {
    const { redactString, redactValue } = require('../utils/logger.js');
    const out = redactString('pan ABCDE1234F acct 50100234567890 aadhaar 2345 6789 0123 phone +919876543210 mail asha@acme.test Bearer eyJhbGciOi.x.y');
    for (const secret of ['ABCDE1234F', '50100234567890', '2345 6789 0123', '9876543210', 'asha@acme.test', 'eyJhbGciOi']) assert.ok(!out.includes(secret), secret);
    assert.ok(out.includes('7890') && out.includes('0123') && out.includes('@acme.test'), 'last digits and domain stay for debugging');
    assert.equal(redactString('order 42 at 2026-12-08T10:00:00Z for emp_123456789abc'), 'order 42 at 2026-12-08T10:00:00Z for emp_123456789abc');
    const meta = redactValue({ password: 'hunter2', accountNumber: '50100234567890', nested: { pan: 'ABCDE1234F', note: 'call 9876543210' } });
    assert.equal(meta.password, '[redacted]');
    assert.equal(meta.accountNumber, '[redacted]');
    assert.equal(meta.nested.pan, '[redacted]');
    assert.equal(meta.nested.note, 'call ••••3210');
});

test('requests: six rights, validated, answered within 90 days', () => {
    assert.deepEqual(Object.keys(P.REQUEST_TYPES), ['access', 'correction', 'erasure', 'withdraw_consent', 'nomination', 'grievance']);
    assert.ok(P.validateRequest({ type: 'hack', details: 'xxxxxx' }).error);
    assert.ok(P.validateRequest({ type: 'access', details: 'x' }).error);
    assert.deepEqual(P.validateRequest({ type: 'correction', details: ' My PAN is wrong ' }), { type: 'correction', details: 'My PAN is wrong' });
    assert.equal(P.requestDueDate('2026-01-01T00:00:00.000Z').slice(0, 10), '2026-04-01');
});

test('retention: exited employees fall due after the retention period; erasure keeps statutory records', () => {
    const users = [
        { id: 'a', name: 'Active', isActive: true },
        { id: 'b', name: 'Old leaver', isActive: false, relievedAt: '2025-01-31', phone: '9876543210', address: 'x', pan: 'ABCDE1234F', uan: '100904829102', aadhaarLast4: '1234' },
        { id: 'c', name: 'Recent leaver', employmentStatus: 'Exited', relievedAt: '2026-11-30' },
        { id: 'd', name: 'Already erased', isActive: false, relievedAt: '2020-01-01', anonymisedAt: '2021-01-01' },
        { id: 'sa', name: 'Owner', role: 'Super Admin', isActive: false }
    ];
    const q = P.retentionQueue(users, [], { today: '2026-12-08', retentionDays: 365 });
    assert.deepEqual(q.map(r => [r.id, r.due]), [['b', true], ['c', false]]);
    assert.equal(q[0].dueOn, '2026-01-31');
    const upd = P.erasureUpdate(users[1], { by: 'hr1', at: '2026-12-08T00:00:00Z' });
    assert.equal(upd.phone, null);
    assert.equal(upd.address, null);
    assert.equal(upd.aadhaarLast4, null);
    assert.ok(!('pan' in upd) && !('uan' in upd) && !('name' in upd), 'PAN, UAN and name are kept for statutory records');
    assert.equal(upd.anonymisedBy, 'hr1');
});

test('breach: detailed report due 72 hours after becoming aware, overdue until sent', () => {
    assert.equal(P.incidentDeadline('2026-12-01T10:00:00.000Z'), '2026-12-04T10:00:00.000Z');
    const open = P.incidentState({ detectedAt: '2026-12-01T10:00:00.000Z' }, '2026-12-05T10:00:00.000Z');
    assert.equal(open.overdue, true);
    assert.equal(open.hoursLeft, -24);
    const sent = P.incidentState({ detectedAt: '2026-12-01T10:00:00.000Z', detailedReportAt: '2026-12-03T00:00:00Z' }, '2026-12-05T10:00:00.000Z');
    assert.equal(sent.overdue, false);
    assert.ok(P.validateIncident({ title: 'x' }).error);
    assert.ok(P.validateIncident({ title: 'Lost laptop', detectedAt: 'not a date' }).error);
});

test('privacy route: signed in, org-scoped, admin/HR for the register, erasure and settings; mounted', () => {
    const src = read('routes/privacy.js');
    assert.match(src, /router\.use\(verifyToken\)/);
    assert.match(src, /router\.use\(requireOrg\)/);
    for (const r of ["router.put('/settings', ADMIN_HR", "router.patch('/requests/:id', ADMIN_HR", "router.get('/retention', ADMIN_HR",
        "router.post('/retention/:userId/erase', ADMIN_HR", "router.get('/incidents', ADMIN_HR", "router.post('/incidents', ADMIN_HR", "router.patch('/incidents/:id', ADMIN_HR"]) {
        assert.ok(src.includes(r), r);
    }
    assert.ok(src.includes("r.requesterId === req.user.id"), 'employees list only their own requests');
    assert.match(read('server.js'), /app\.use\("\/api\/privacy", privacyRoutes\)/);
});

test('downloads of full personal data are audit-logged first, and not handed over if that fails', () => {
    const mr = read('admin-master-report.js');
    const logAt = mr.indexOf('/api/privacy/export-log');
    assert.ok(logAt > 0 && logAt < mr.indexOf('new Blob('), 'logged before the file is built');
    assert.match(mr, /Download not started/);
    assert.match(read('routes/reports.js'), /recordAudit\(req, 'MASTER_REPORT_VIEWED'/);
    const bank = read('bank-export-service.js');
    assert.ok(bank.indexOf("await logExport('Bank transfer file'") < bank.indexOf('const blob = new Blob([compiled.fileContent]'));
    assert.match(read('admin-payroll-documents.html'), /await logExport\('Statutory filing pack CSV'/);
    assert.match(read('services/audit-log.js'), /rawCollection\('audit_logs'\)\.add\(entry\)/);
});

test('privacy pages exist and are in every sidebar', () => {
    assert.match(read('admin-privacy.html'), /<script type="module" src="admin-privacy\.js"><\/script>/);
    assert.match(read('admin-dashboard.html'), /href="admin-privacy\.html"/);
    assert.match(read('hrms-dashboard.html'), /href="admin-privacy\.html"/);
    for (const f of ['employee-dashboard.html', 'employee-docs.html', 'manager-dashboard.html']) assert.match(read(f), /href="employee-privacy\.html"/, f);
    const emp = read('employee-privacy.html');
    assert.ok(emp.includes("api('/my-data')") && emp.includes("api('/requests'"));
});

test('payroll disbursement exports real records only, never samples, and logs before handing over', () => {
    const page = read('payroll-disbursement.html');
    for (const sample of ['50100492819200', 'Abhishek Rai', 'Rohit Kumar', 'Sneha Sharma', 'dummyData']) assert.ok(!page.includes(sample), sample);
    const gen = page.slice(page.indexOf('window.generateBankFile = async function'), page.indexOf('function disbursementGaps'));
    assert.ok(gen.includes('const records = cachedEmployeeRecords || [];'));
    assert.ok(gen.includes('disbursementGaps(records)'), 'blocked when an account number or IFSC is missing');
    assert.ok(gen.includes('askDebitAccount()'), 'the payer account is the organization\'s, not a sample');
    assert.ok(gen.indexOf("await logExport('Bank disbursement file'") < gen.indexOf('saveFile('));
    const exp = page.slice(page.indexOf('window.downloadExport = async function'));
    assert.ok(exp.includes('const records = cachedEmployeeRecords || [];'));
    assert.ok(exp.indexOf("await logExport('Payout register'") < exp.indexOf('XLSX.writeFile'));
    assert.match(page, /import \{ logExport \} from "\.\/data-export-log\.js";/);
});

test('payroll disbursement: the pay period is picked in the header, this month by default, never a fixed month', () => {
    const page = read('payroll-disbursement.html');
    assert.ok(!/September 2026|Sep 2026|30-09-2026|SAL-SEP-/.test(page), 'no fixed September period left');
    assert.match(page, /<input type="month" id="disbursementPeriodPicker"/);
    const start = page.indexOf('const PERIOD_MONTHS');
    const src = page.slice(start, page.indexOf('const PAY_PERIOD ='));
    const resolvePayPeriod = new Function(`${src}; return resolvePayPeriod;`)();
    assert.deepEqual(resolvePayPeriod('?period=2027-02'), { key: '2027-02', label: 'February 2027', short: 'Feb', year: 2027, payDate: '28-02-2027' });
    assert.equal(resolvePayPeriod('?period=2028-02').payDate, '29-02-2028');
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    assert.equal(resolvePayPeriod('').key, thisMonth);
    assert.equal(resolvePayPeriod('?period=2026-13').key, thisMonth, 'a bad period falls back to this month');
    assert.ok(start < page.indexOf("where(\"wagePeriod\", \"==\", CURRENT_PERIOD)"), 'defined before the listeners use it');
});

test('payroll bank file and submission use only the records and period sent, never a sample person or fixed month', () => {
    const src = read('routes/payroll.js');
    assert.ok(!/Aditi Rao|'September 2026'|'August 2026'/.test(src), 'no sample employee or fixed month left');
    assert.equal(src.split('const input = batchInput(req.body);').length - 1, 2, 'generate-file and submit both check their input');
    const { batchInput } = require('../routes/payroll.js');
    assert.ok(batchInput({ period: 'December 2026' }).error, 'no records is refused');
    assert.ok(batchInput({ period: 'December 2026', records: [] }).error);
    assert.ok(batchInput({ records: [{ employee_id: 'E1' }] }).error, 'no period is refused');
    assert.ok(batchInput({ records: [{ employee_id: 'E1' }], period: '2026-12' }).error);
    const rec = [{ employee_id: 'E1', net_payable_amount: 100 }];
    assert.deepEqual(batchInput({ records: rec, period: ' December 2026 ' }), { records: rec, period: 'December 2026' });
});

test('only admin and HR can take out files with full bank details, whoever can open the page', () => {
    const src = read('routes/privacy.js');
    assert.ok(src.includes("const FULL_DATA_EXPORTS = ['Bank transfer file', 'Bank disbursement file', 'Payout register', 'Statutory filing pack CSV'];"));
    assert.ok(src.includes('if (FULL_DATA_EXPORTS.includes(what) && !seesFullIdentifiers(req.user)) {'));
    assert.ok(src.indexOf('PERSONAL_DATA_EXPORT_REFUSED') < src.indexOf("'PERSONAL_DATA_EXPORT', {"));
});
