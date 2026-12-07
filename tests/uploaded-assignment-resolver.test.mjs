import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveUploadedAssignments } = require('../services/uploaded-assignment-resolver.js');

// Minimal stand-in for organizations/{orgId} in the Admin SDK
function fakeOrg(data) {
    const snap = (rows) => ({ empty: rows.length === 0, docs: rows.map(([id, d]) => ({ id, data: () => d })) });
    const coll = (name) => {
        const rows = () => Object.entries(data[name] || {}).filter(([id]) => !id.includes('/'));
        const q = (filter, n) => ({
            get: async () => snap(rows().filter(([, d]) => !filter || d[filter[0]] === filter[1]).slice(0, n ?? Infinity)),
            where: (f, _op, v) => q([f, v], n),
            limit: (k) => q(filter, k)
        });
        return {
            ...q(null),
            listDocuments: async () => Object.keys(data[name] || {}).map(id => ({
                id,
                collection: (sub) => ({ get: async () => snap(Object.entries((data[name][id] || {})[sub] || {})) })
            }))
        };
    };
    return { collection: coll };
}

const FULL = {
    employee_types: { FULL_TIME: { categoryCode: 'FULL_TIME', categoryName: 'Full-Time Regular', probationDays: 180, noticePeriodDays: 60, isActive: true } },
    business_units: { 'BU-TECH': { businessUnitCode: 'BU-TECH', businessUnitName: 'Technology', allowedEmployeeTypes: ['FULL_TIME'] } },
    sub_departments: { 'ENG-BACKEND': { subDepartmentCode: 'ENG-BACKEND', subDepartmentName: 'Backend', departmentCode: 'ENG' } },
    shifts: { 'SHIFT-GEN': { shiftCode: 'SHIFT-GEN', shiftName: 'General', startTime: '09:30', endTime: '18:30' } },
    attendance_policies: { 'ATT-STD': { attendancePolicyCode: 'ATT-STD', policyName: 'Standard Attendance', isActive: true } },
    salary_structures: {
        'E1_v_2025-04-01': { employeeId: 'E1', effectiveFrom: '2025-04-01', structureName: 'FY25' },
        'E1_v_2026-04-01': { employeeId: 'E1', effectiveFrom: '2026-04-01', structureName: 'FY26' },
        'E2_v_2026-04-01': { employeeId: 'E2', effectiveFrom: '2026-04-01', structureName: 'Other' }
    },
    holiday_calendars: {
        HOL_BLR_2026: { holidays: { h1: { holidayName: 'Diwali', holidayDate: '2099-11-08', locationCode: 'LOC-BLR' }, h2: { holidayName: 'Pongal', holidayDate: '2099-01-14', locationCode: 'LOC-CHN' } } }
    },
    statutory_rules: { EPF: { complianceCode: 'EPF', complianceName: 'Provident Fund', isActive: true }, OLD: { complianceCode: 'OLD', isActive: false } },
    policies: {
        p1: { policyName: 'Code of Conduct' },
        p2: { policyName: 'Contractor Agreement', applicableEmployeeTypes: ['CONTRACT'] },
        p3: { policyName: 'Tech On-call', applicableBusinessUnits: ['BU-TECH'], isActive: true }
    }
};

const EMP = { employeeId: 'E1', jobDetails: { employmentCategoryCode: 'FULL_TIME', businessUnitCode: 'BU-TECH', subDepartmentCode: 'ENG-BACKEND', shiftCode: 'SHIFT-GEN', locationCode: 'LOC-BLR' } };

test('each category is resolved from the uploaded master the employee record points to', async () => {
    const r = await resolveUploadedAssignments(fakeOrg(FULL), 'uid-1', EMP);
    const c = r.categories;
    assert.equal(c.employeeType.status, 'assigned');
    assert.match(c.employeeType.label, /Full-Time Regular \(probation 180 days, notice 60 days\)/);
    assert.equal(c.businessUnit.source, 'business_units/BU-TECH');
    assert.equal(c.businessUnit.warning, undefined);
    assert.equal(c.subDepartment.label, 'Backend (ENG)');
    assert.equal(c.shift.label, 'General 09:30-18:30');
    assert.equal(c.attendancePolicy.status, 'default', 'only one policy uploaded, so it applies');
    assert.equal(c.salary.label, 'FY26', 'latest revision in effect');
    assert.equal(c.salary.revisions, 2);
    assert.equal(c.holidayCalendar.code, 'HOL_BLR_2026');
    assert.match(c.holidayCalendar.label, /1 holidays at LOC-BLR/);
    assert.deepEqual(c.statutoryRules.items, ['Provident Fund']);
    assert.deepEqual(c.policies.items, ['Code of Conduct', 'Tech On-call']);
});

test('a code missing from the master and a master never uploaded are told apart', async () => {
    const data = { ...FULL, shifts: {} };
    const emp = { ...EMP, jobDetails: { ...EMP.jobDetails, businessUnitCode: 'BU-GHOST' } };
    const c = (await resolveUploadedAssignments(fakeOrg(data), 'uid-1', emp)).categories;
    assert.equal(c.businessUnit.status, 'missing');
    assert.match(c.businessUnit.message, /BU-GHOST is on the employee record but not in the uploaded business units/);
    assert.equal(c.shift.status, 'not_uploaded');
});

test('a business unit that does not allow the employee type is flagged', async () => {
    const data = { ...FULL, business_units: { 'BU-TECH': { businessUnitCode: 'BU-TECH', businessUnitName: 'Technology', allowedEmployeeTypes: ['CONTRACT'] } } };
    const c = (await resolveUploadedAssignments(fakeOrg(data), 'uid-1', EMP)).categories;
    assert.match(c.businessUnit.warning, /does not allow employee type FULL_TIME/);
});

test('an employee with no salary structure of their own is reported as missing', async () => {
    const c = (await resolveUploadedAssignments(fakeOrg(FULL), 'uid-9', { employeeId: 'E9' })).categories;
    assert.equal(c.salary.status, 'missing');
});
