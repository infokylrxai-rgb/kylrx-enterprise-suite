// Company setup: employee code format, departments per company, policies aimed at departments or
// roles and shown to those people, "Start fresh", and no built-in sample data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const C = require('../services/employee-code.js');
const A = require('../services/policy-audience.js');
const F = require('../services/fresh-start.js');

test('employee code format: company code required, parts optional, codes follow it', () => {
    assert.ok(C.validateFormat({}).error, 'no company code, no format');
    assert.ok(C.validateFormat({ companyCode: '1AB' }).error, 'must start with a letter');
    assert.ok(C.validateFormat({ companyCode: 'BOS', digits: 2 }).error);
    assert.ok(C.validateFormat({ companyCode: 'BOS', digits: 3, startAt: 1000 }).error, 'first number must fit the digits');
    const { format } = C.validateFormat({ companyCode: ' bos ', includeDepartment: true, includeYear: true, digits: 4, startAt: 7 });
    assert.equal(format.companyCode, 'BOS');
    assert.equal(C.formatCode(format, 7, { type: 'intern', department: { departmentCode: 'ENG' }, year: 2027 }), 'BOS-ENG-2027-0007');
    const plain = C.validateFormat({ companyCode: 'ACME' }).format;
    assert.equal(C.formatCode(plain, 12), 'ACME-0012');
    assert.equal(C.exampleCode({ ...plain, includeType: true }), 'ACME-FTE-0001');
});

test('employment types map to short codes however they are spelled', () => {
    assert.equal(C.typeCode('full-time'), 'FTE');
    assert.equal(C.typeCode('CAT_INT_GRAD'), 'INT');
    assert.equal(C.typeCode('CAT_CON_TVC'), 'CON');
    assert.equal(C.typeCode('CONSULTANT'), 'CNS');
    assert.equal(C.typeCode('CAT_TEMP_OPS'), 'TMP');
    assert.equal(C.typeCode('CAT_FT_REG'), 'FTE');
});

test('departments: validated, and stored under an id unique to the company', () => {
    assert.ok(C.validateDepartment({ name: 'E', code: 'ENG' }).error);
    assert.ok(C.validateDepartment({ name: 'Engineering', code: 'E' }).error);
    assert.deepEqual(C.validateDepartment({ name: '  Human   Resources ', code: 'hr' }).department, { name: 'Human Resources', code: 'HR' });
    assert.notEqual(C.departmentId('org_a', 'Engineering'), C.departmentId('org_b', 'Engineering'));
    assert.equal(C.departmentId('org_a', 'R & D'), 'org_a--r-d');
});

test('company setup route: owner-only format and start fresh, admin/HR codes and departments; mounted', () => {
    const src = read('routes/org-setup.js');
    for (const r of ["router.put('/code-format', ownerOnly", "router.post('/next-code', authorize(ADMIN_HR_ROLES)", "router.post('/departments', authorize(ADMIN_HR_ROLES)",
        "router.get('/start-fresh', ownerOnly", "router.get('/start-fresh/backup', ownerOnly", "router.post('/start-fresh', ownerOnly"]) {
        assert.ok(src.includes(r), r);
    }
    assert.ok(src.includes("already used by another organization"), 'company codes are unique across companies');
    assert.ok(src.includes('db.runTransaction'), 'codes are handed out in a transaction');
    assert.match(read('server.js'), /app\.use\("\/api\/org-setup", orgSetupRoutes\)/);
    assert.match(read('server.js'), /app\.use\("\/api\/my-policies", myPoliciesRoutes\)/);
});

test('no employee code is invented: no CORP, no made-up starting numbers, no browser counters', () => {
    const hr = read('routes/hr-os.js');
    assert.ok(!/entity: 'CORP'|seqStart: 1050/.test(hr), 'hr-os no longer has the fixed format');
    assert.ok(hr.includes("const { allocateCode } = require('./org-setup');"));
    const svc = read('code-engine-service.js');
    assert.ok(!/CORP|startSeqMap|localStorage/.test(svc), 'no browser fallback codes');
    assert.ok(svc.includes('/api/org-setup/next-code'));
    const app = read('admin-app.js');
    assert.ok(!app.includes("`EMP${String(nextSeq)"), 'Add Employee does not guess EMP numbers');
    assert.ok(app.includes("fetch('/api/org-setup/next-code'"));
    assert.ok(!read('onboarding-reference-import.js').includes("'EMP' + String(max"), 'bulk import does not guess');
    assert.ok(!read('onboarding-wizard.html').includes('codeEngine.generateCode'), 'employees do not make their own code');
    assert.ok(!read('admin-conversion-hub.html').includes('fallbackId'), 'no fake "recorded" message with a made-up ID');
    const engine = read('admin-code-engine.html');
    assert.ok(engine.includes("fetch('/api/org-setup'") && engine.includes('admin-company-setup.html'));
});

test('policy audience: departments or roles must be chosen from the real ones', () => {
    const opts = { departments: [{ id: 'd1', name: 'Engineering' }, { id: 'd2', name: 'Finance' }], jobTitles: ['Accountant'] };
    assert.ok(A.normalizeAudience({ scope: 'Departmental', targetDepartments: [] }, opts).error);
    assert.ok(A.normalizeAudience({ scope: 'Departmental', targetDepartments: ['nope'] }, opts).error);
    assert.deepEqual(A.normalizeAudience({ scope: 'Departmental', targetDepartments: ['d2'] }, opts).targetDepartments, [{ id: 'd2', name: 'Finance' }]);
    assert.ok(A.normalizeAudience({ scope: 'Specific Role', targetRoles: ['CEO'] }, opts).error, 'a job title nobody has');
    assert.deepEqual(A.normalizeAudience({ scope: 'Specific Role', targetRoles: ['role:manager', 'Accountant', 'Accountant'] }, opts).targetRoles, ['role:manager', 'Accountant']);
    assert.equal(A.normalizeAudience({ scope: 'Hybrid Only' }, opts).scope, 'Global');
});

test('policy audience: who sees a policy', () => {
    const dept = { scope: 'Departmental', targetDepartments: [{ id: 'd2', name: 'Finance' }] };
    assert.ok(A.appliesTo(dept, { departmentId: 'd2' }));
    assert.ok(A.appliesTo(dept, { department: 'finance' }), 'matched by name too');
    assert.ok(!A.appliesTo(dept, { departmentId: 'd1', department: 'Engineering' }));
    const roles = { scope: 'Specific Role', targetRoles: ['role:manager', 'Accountant'] };
    assert.ok(A.appliesTo(roles, { role: 'Manager' }));
    assert.ok(A.appliesTo(roles, { role: 'Employee', designation: 'accountant' }));
    assert.ok(!A.appliesTo(roles, { role: 'Employee', designation: 'Engineer' }));
    assert.ok(A.appliesTo({ scope: 'Global' }, {}));
    assert.ok(A.appliesTo({ scope: 'Departmental' }, {}), 'older policies without targets reach everyone');
    assert.equal(A.audienceLabel(roles), 'All managers, Accountant');
    assert.equal(A.audienceLabel({ scope: 'Global' }), 'Everyone');
});

test('policies: wizard picks real departments/roles and needs text; employees and managers see their own', () => {
    const route = read('routes/policies.js');
    assert.ok(route.includes("router.get('/audience-options'"));
    assert.ok(route.includes('audience.normalizeAudience(req.body || {}, options)'));
    assert.ok(route.includes('signedPercentage: target.length ? Math.round'), 'signed share from real acknowledgements');
    const wizard = read('admin-policy-center.html');
    assert.ok(!wizard.includes('Hybrid Only'));
    assert.ok(wizard.includes('id="policyText"') && wizard.includes("targetDepartments: scope === 'Departmental' ? chosen : []"));
    const mine = read('routes/my-policies.js');
    assert.ok(mine.includes('audience.appliesTo(p, person)'));
    assert.ok(mine.includes("router.post('/:id/acknowledge'"));
    for (const page of ['employee-policy.html', 'manager-policy.html']) {
        const s = read(page);
        assert.ok(!/HRFlow|Code of Conduct|Cybersecurity Specialist|MAY 2026/.test(s), `${page}: no built-in sample policies`);
        assert.ok(s.includes('/api/my-policies') && s.includes('loadMyPolicies();'), page);
        assert.ok(!s.includes('recorded locally and will sync'), `${page}: a failed save is not shown as saved`);
    }
});

test('start fresh: keeps admins, setup, audit log and breach records; refused once money has moved', () => {
    for (const kept of ['organizations', 'departments', 'command_centers', 'audit_logs', 'privacy_incidents', 'bank_transfers', 'disbursement_logs', 'shifts', 'holidays']) {
        assert.ok(!F.CLEAR_COLLECTIONS.includes(kept), `${kept} is kept`);
    }
    for (const cleared of ['users', 'employees', 'attendance', 'leave_requests', 'payroll_runs', 'policies', 'notifications']) {
        assert.ok(F.CLEAR_COLLECTIONS.includes(cleared), `${cleared} is cleared`);
    }
    assert.ok(F.keepsUser({ id: 'x', role: 'Super Admin' }, 'me'));
    assert.ok(F.keepsUser({ id: 'EMP1', linkedAuthUid: 'me', role: 'Employee' }, 'me'), 'the person doing it');
    assert.ok(!F.keepsUser({ id: 'EMP2', role: 'HRMS' }, 'me'));
    assert.ok(F.refusal({ moneyCounts: { bank_transfers: 1 } }));
    assert.ok(F.refusal({ payrollRuns: [{ status: 'APPROVED' }] }));
    assert.equal(F.refusal({ moneyCounts: {}, payrollRuns: [{ status: 'DRAFT' }] }), null);
    assert.ok(F.nameMatches('  bosco   industries ', { Display_Name: 'Bosco Industries' }));
    assert.ok(!F.nameMatches('Bosco', { Display_Name: 'Bosco Industries' }));
    const fresh = { backupToken: 't1', backupAt: '2026-12-09T10:00:00.000Z' };
    assert.ok(F.backupStillValid(fresh, 't1', Date.parse('2026-12-09T10:29:00Z')));
    assert.ok(!F.backupStillValid(fresh, 't1', Date.parse('2026-12-09T10:31:00Z')), 'backup older than 30 minutes');
    assert.ok(!F.backupStillValid(fresh, 'other', Date.parse('2026-12-09T10:01:00Z')));
    const route = read('routes/org-setup.js');
    assert.ok(route.indexOf('F.nameMatches(b.confirmName') < route.indexOf('batch.delete(r)'));
    assert.ok(route.indexOf('F.backupStillValid(state.org.freshStart, b.backupToken)') < route.indexOf('batch.delete(r)'));
    assert.ok(route.includes("await orgRef(orgId).update({ freshStart:"), 'the used backup token is cleared');
});

test('no invented departments or sample alerts for a company that has none', () => {
    assert.ok(!read('pms-service.js').includes("id: 'dept-eng'"));
    const nc = read('admin-notification-center.js');
    assert.ok(!/Priya Sharma|Kavita Krishnamurthy|EMP-882/.test(nc));
    assert.ok(nc.includes('return { actionable: [], informational: [] };'));
});

test('company setup page: in the admin and HR sidebars, loads its script after the sign-in token helper', () => {
    assert.match(read('admin-company-setup.html'), /<script type="module" src="admin-company-setup\.js"><\/script>/);
    assert.match(read('admin-dashboard.html'), /href="admin-company-setup\.html"/);
    assert.match(read('hrms-dashboard.html'), /href="admin-company-setup\.html"/);
    assert.match(read('admin-company-setup.js'), /^import '\.\/firebase-config\.js';$/m);
    assert.match(read('admin-privacy.js'), /^import '\.\/firebase-config\.js';$/m);
});
