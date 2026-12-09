// Salaries are paid from the company's net banking with the bank file. Nothing in the app may
// tell anyone a salary was paid until an admin marks it paid, and no bank file may carry
// an invented amount or account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('no fake "1-Click" that only marks payslips paid (the real one goes through Cashfree)', () => {
    const page = read('admin-payroll-documents.html');
    assert.ok(!/triggerDisbursement|disburseModal|paymentAuthority|HRMS \(Automated Gateway\)|Live Gateway Active|HDFC Direct Host-to-Host|API Ping/.test(page));
    assert.ok(!/Initiating payment to/.test(page), 'no per-row "Pay" that only shows a message');
    const svc = read('payroll-doc-service.js');
    assert.ok(!/disburseSalaries|generateMonthlyBatch|Simulated 10% deduction|emp\.salary \|\| 50000/.test(svc));
});

test('"Mark paid" is a deliberate step by a person, and is recorded', () => {
    const page = read('admin-payroll-documents.html');
    assert.ok(page.includes('onclick="markPayslipPaid(this.dataset.docId, this.dataset.name)"'));
    assert.ok(page.includes('Has the bank already paid'), 'asks before marking');
    const svc = read('payroll-doc-service.js');
    assert.match(svc, /export async function markSalaryPaid\(payrollDocId\)/);
    assert.ok(svc.includes("paidBy: auth.currentUser ? auth.currentUser.uid : ''"));
    assert.ok(svc.includes("action: 'Salary marked paid'"));
});

test('approving bank details does not mark a salary paid or announce a payout', () => {
    const s = read('bank-verification-service.js');
    assert.ok(!/status: 'Paid'|Salary Disbursed|Payout Processed|vData\.amount \|\| 50000/.test(s));
    assert.ok(s.includes('Your bank details have been approved.'));
});

test('bank file: only unpaid payslips with approved bank details; no invented amounts or debit account', () => {
    const page = read('admin-payroll-documents.html');
    assert.ok(!/userData\.salary \|\| 50000|exporting organization directory/.test(page));
    assert.ok(page.includes("where('status', '==', 'Generated')"), 'reads every unpaid payslip, not the 50 on screen');
    assert.ok(page.includes('e.bankComplete && Number(e.net) > 0'));
    assert.ok(page.includes('await exportBankTransferCSV(payable'), 'waits for the download');
    for (const f of ['bank-export-service.js', 'services/bank-disbursement-file-engine.mjs', 'services/bank-export-generation-engine.mjs',
        'services/file-generation-submission-pipeline.mjs', 'services/payroll-disbursement-api.mjs']) {
        assert.ok(!read(f).includes('50200012345678'), `${f}: no made-up company debit account`);
    }
});

test('payroll page shows nothing made up before or without data', () => {
    const page = read('admin-payroll-documents.html');
    assert.ok(!/Arjun Mehta|Sarah Jenkins|Michael Scott|842 Documents|98% complete|92 of 92|Cycle: October 2026/.test(page));
    assert.ok(!page.includes('[45, 25, 20, 10]'), 'no template chart split');
    assert.ok(page.includes('${escC(r.name)}'), 'names are escaped');
    assert.ok(!/Decentro|btnInitiateDisbursement|ADM_CHECKER_002/.test(read('public/js/admin-payroll-console.js')));
});
