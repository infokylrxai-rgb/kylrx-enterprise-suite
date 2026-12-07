import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { checkDocs, applyOverride } = require('../onboarding-rule-checks.js');

test('statutory rows at the standard PF, ESI and TDS rates pass', () => {
    const docs = [
        { complianceCode: 'EPF', complianceName: 'Employees Provident Fund', isApplicable: true, employeeContributionRate: 12, employerContributionRate: 12 },
        { complianceCode: 'EPF_10', complianceName: 'Provident Fund', isApplicable: true, employeeContributionRate: 10, employerContributionRate: '10%' },
        { complianceCode: 'ESIC', complianceName: 'Employees State Insurance', isApplicable: true, employeeContributionRate: 0.75, employerContributionRate: 3.25 },
        { complianceCode: 'TDS', complianceName: 'Tax Deducted at Source', isApplicable: true, employeeContributionRate: 'Slab', employerContributionRate: 0 },
        { complianceCode: 'PT_KA', complianceName: 'Professional Tax', isApplicable: true, employeeContributionRate: 200, employerContributionRate: 0 }
    ];
    assert.deepEqual(checkDocs('statutory', docs), []);
});

test('a wrong PF %, ESI % or TDS % is reported with the expected value', () => {
    const issues = checkDocs('statutory', [
        { complianceCode: 'EPF', complianceName: 'Provident Fund', isApplicable: true, employeeContributionRate: 15, employerContributionRate: 12 },
        { complianceCode: 'ESI', complianceName: 'ESI', isApplicable: true, employeeContributionRate: 1.75, employerContributionRate: 4.75 },
        { complianceCode: 'TDS', complianceName: 'TDS', isApplicable: true, employeeContributionRate: 45, employerContributionRate: 0 }
    ]);
    assert.equal(issues.length, 4);
    assert.match(issues[0].message, /EPF: PF employee rate is 15%, expected 12%/);
    assert.equal(issues[1].expected, '0.75%');
    assert.equal(issues[2].expected, '3.25%');
    assert.match(issues[3].message, /TDS employee rate is 45%, expected between 0% and 30%/);
});

test('rows marked not applicable are not checked', () => {
    assert.deepEqual(checkDocs('statutory', [{ complianceCode: 'ESI', isApplicable: false, employeeContributionRate: 9 }]), []);
});

test('field rules catch TDS %, PF % and percentages over 100 in any template', () => {
    const issues = checkDocs('salaryStructure', [
        { employeeId: 'E1', tdsRatePct: 35, basicPct: 50 },
        { employeeId: 'E2', pfEmployeeRate: 8, components: { hraPercent: 140 } },
        { employeeId: 'E3', tdsRatePct: 10, pfEmployerRate: 12 }
    ]);
    assert.deepEqual(issues.map(i => [i.record, i.field]), [['E1', 'tdsRatePct'], ['E2', 'pfEmployeeRate'], ['E2', 'components.hraPercent']]);
});

test('an override is stamped only on the records it covers', () => {
    const docs = [{ employeeId: 'E1', tdsRatePct: 35 }, { employeeId: 'E2', tdsRatePct: 10 }];
    const issues = checkDocs('finance', docs);
    const out = applyOverride(docs, issues, { by: 'hr@acme.test', reason: 'Approved by finance', at: '2026-12-07T00:00:00.000Z' });
    assert.deepEqual(out[0].ruleOverride, { overriddenBy: 'hr@acme.test', reason: 'Approved by finance', overriddenAt: '2026-12-07T00:00:00.000Z', values: [{ field: 'tdsRatePct', value: 35, expected: 'between 0% and 30%' }] });
    assert.equal(out[1].ruleOverride, undefined);
    assert.equal(docs[0].ruleOverride, undefined, 'input is not mutated');
});

test('every save button on the upload page goes through the rule guard first', () => {
    const src = fs.readFileSync(new URL('../admin-onboarding-upload.js', import.meta.url), 'utf8');
    const calls = src.match(/await execute\w+Ingest\(([^)]*)\)/g) || [];
    assert.ok(calls.length >= 19);
    for (const c of calls) assert.match(c, /\(docsToSave\)$/, c);
    const html = fs.readFileSync(new URL('../admin-onboarding-upload.html', import.meta.url), 'utf8');
    assert.ok(html.indexOf('onboarding-rule-checks.js') > 0 && html.indexOf('onboarding-rule-checks.js') < html.indexOf('admin-onboarding-upload.js'));
});
