// One-click salary payment: built on the server from unpaid payslips, approved by a second
// admin, sent through a (fake) Cashfree, and the payslips follow the result.
// No network and no real gateway: the provider and the database are in-memory fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.NODE_ENV = 'test';
const { PayrollDisbursementService } = require('../services/payroll/payrollDisbursementService.js');
const { startPayRun, STATUS } = require('../services/payroll/salaryPayRun.js');

// ── a small in-memory Firestore ──────────────────────────────────────────────
function fakeDb() {
    const store = new Map();               // path -> data
    let autoId = 0;
    const docRef = (path) => ({
        id: path.split('/').pop(), path,
        get: async () => ({ exists: store.has(path), id: path.split('/').pop(), data: () => (store.has(path) ? { ...store.get(path) } : undefined) }),
        set: async (data, opts) => { store.set(path, opts && opts.merge ? { ...(store.get(path) || {}), ...data } : { ...data }); },
        update: async (data) => { if (!store.has(path)) throw new Error('no doc ' + path); store.set(path, { ...store.get(path), ...data }); },
        collection: (name) => colRef(`${path}/${name}`)
    });
    const colRef = (path, filters = []) => ({
        doc: (id) => docRef(`${path}/${id ?? 'auto' + (++autoId)}`),
        add: async (data) => { const r = docRef(`${path}/auto${++autoId}`); await r.set(data); return r; },
        where: (field, op, value) => colRef(path, [...filters, [field, value]]),
        get: async () => {
            const docs = [...store.entries()]
                .filter(([p]) => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/'))
                .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
                .map(([p, d]) => ({ id: p.split('/').pop(), ref: docRef(p), exists: true, data: () => ({ ...d }) }));
            return { docs, size: docs.length, forEach: (fn) => docs.forEach(fn) };
        }
    });
    return {
        store,
        collection: (name) => colRef(name),
        batch: () => { const ops = []; return { set: (ref, data, o) => ops.push(() => ref.set(data, o)), commit: async () => { for (const op of ops) await op(); } }; },
        runTransaction: async (fn) => fn({
            get: (ref) => ref.get(),
            update: (ref, data) => ref.update(data)
        })
    };
}

// ── a fake gateway: account numbers ending in 0 are rejected ─────────────────
function fakeProvider() {
    const transfers = [];
    return {
        apiVersion: 'v2', environment: 'sandbox', transfers,
        getBalance: async () => ({ availableBalance: 1000000 }),
        ensureBeneficiary: async ({ beneficiaryId }) => ({ beneficiaryId }),
        createTransfer: async (t) => {
            transfers.push(t);
            return t.beneficiaryId.endsWith('E3')
                ? { status: 'FAILURE', message: 'Account closed' }
                : { status: 'SUCCESS', utr: 'UTR' + transfers.length };
        }
    };
}

function seed(db) {
    const put = (p, d) => db.store.set(p, d);
    // three unpaid payslips in org A, one in org B, one already paid
    put('payroll_documents/P1', { orgId: 'orgA', status: 'Generated', employeeId: 'E1', employeeName: 'Asha', period: 'December 2026', netPay: 50000 });
    put('payroll_documents/P2', { orgId: 'orgA', status: 'Generated', employeeId: 'E2', employeeName: 'Bala', period: 'December 2026', grossSalary: 40000, deductions: 4000 });
    put('payroll_documents/P3', { orgId: 'orgA', status: 'Generated', employeeId: 'E3', employeeName: 'Chitra', period: 'December 2026', netPay: 30000 });
    put('payroll_documents/P4', { orgId: 'orgA', status: 'Generated', employeeId: 'E4', employeeName: 'Dev', period: 'December 2026', netPay: 25000 });
    put('payroll_documents/P5', { orgId: 'orgA', status: 'Paid', employeeId: 'E5', employeeName: 'Esha', netPay: 10000 });
    put('payroll_documents/Q1', { orgId: 'orgB', status: 'Generated', employeeId: 'E1', employeeName: 'Other', netPay: 99999 });
    // bank details: E1 approved in Bank Verifications, E2 and E3 from the import, E4 none
    put('payroll_profiles/E1', { orgId: 'orgA', bankVerificationStatus: 'Verified', accountNumber: '123456789012', routingCode: 'HDFC0001234', bankName: 'HDFC' });
    put('organizations/orgA/employee_finance/E2', { banking: { accountNumber: '223456789012', ifsc: 'ICIC0001234', accountHolderName: 'Bala K' } });
    put('organizations/orgA/employee_finance/E3', { banking: { accountNumber: '323456789012', ifsc: 'SBIN0001234', accountHolderName: 'Chitra R' } });
    // a record from another organisation is never used
    put('payroll_profiles/E4', { orgId: 'orgB', bankVerificationStatus: 'Verified', accountNumber: '423456789012', routingCode: 'HDFC0009999' });
}

const statusOf = (db, id) => db.store.get(`payroll_documents/${id}`).status;

test('one click builds the payment from unpaid payslips; a second admin approves; payslips follow Cashfree', async () => {
    const db = fakeDb(); seed(db);
    const provider = fakeProvider();
    const service = new PayrollDisbursementService({ db, provider, concurrency: 1 });

    const { batch, skipped } = await startPayRun({ db, service, orgId: 'orgA', makerId: 'admin1' });
    assert.equal(batch.status, 'PENDING_APPROVAL');
    assert.deepEqual(batch.records.map(r => [r.employeeId, r.amount]).sort(), [['E1', 50000], ['E2', 36000], ['E3', 30000]]);
    assert.equal(batch.summary.totalAmount, 116000);
    assert.deepEqual(skipped, [{ name: 'Dev', reason: 'no approved bank details' }]);
    assert.equal(batch.records.find(r => r.employeeId === 'E1').beneficiary.IFSC, 'HDFC0001234', 'HR-approved account used');
    for (const id of ['P1', 'P2', 'P3']) assert.equal(statusOf(db, id), STATUS.AWAITING);
    assert.equal(statusOf(db, 'P4'), 'Generated');
    assert.equal(statusOf(db, 'Q1'), 'Generated', 'another company is untouched');
    assert.equal(provider.transfers.length, 0, 'no money moves before approval');

    await assert.rejects(service.approveDisbursementBatch(batch.batchId, 'admin1', '', 'orgA'), /cannot approve their own/);
    await assert.rejects(service.executeCashfreePayoutBatch(batch.batchId, { orgId: 'orgA' }), /must be APPROVED/);
    await service.approveDisbursementBatch(batch.batchId, 'admin2', '', 'orgA');
    const result = await service.executeCashfreePayoutBatch(batch.batchId, { orgId: 'orgA' });

    assert.equal(result.succeeded, 2); assert.equal(result.failed, 1);
    assert.equal(statusOf(db, 'P1'), 'Paid');
    assert.equal(db.store.get('payroll_documents/P1').utr.startsWith('UTR'), true);
    assert.equal(statusOf(db, 'P2'), 'Paid');
    assert.equal(statusOf(db, 'P3'), 'Generated', 'a failed transfer goes back to unpaid');
    assert.equal(db.store.get('payroll_documents/P3').lastPaymentError, 'Account closed');
    const notes = [...db.store.entries()].filter(([p, d]) => p.startsWith('notifications/') && d.title === 'Salary paid');
    assert.equal(notes.length, 2, 'only people actually paid are told');
});

test('the same payslip cannot be in two payments, and cancelling gives it back', async () => {
    const db = fakeDb(); seed(db);
    const service = new PayrollDisbursementService({ db, provider: fakeProvider() });
    const first = await startPayRun({ db, service, orgId: 'orgA', makerId: 'admin1' });
    // only Dev is left unpaid, and Dev has no bank details
    await assert.rejects(startPayRun({ db, service, orgId: 'orgA', makerId: 'admin1' }), /Nobody can be paid yet/);

    await service.cancelDisbursementBatch(first.batch.batchId, 'admin1', 'orgA');
    for (const id of ['P1', 'P2', 'P3']) assert.equal(statusOf(db, id), 'Generated');
    await assert.rejects(service.approveDisbursementBatch(first.batch.batchId, 'admin2', '', 'orgA'), /cannot be approved: it is CANCELLED/);
    const again = await startPayRun({ db, service, orgId: 'orgA', makerId: 'admin1' });
    assert.equal(again.batch.records.length, 3);
});

test('nothing to pay, or nobody with bank details, is refused clearly', async () => {
    const db = fakeDb();
    const service = new PayrollDisbursementService({ db, provider: fakeProvider() });
    await assert.rejects(startPayRun({ db, service, orgId: 'orgA', makerId: 'a' }), /no unpaid payslips/i);
    db.store.set('payroll_documents/X', { orgId: 'orgA', status: 'Generated', employeeId: 'E9', employeeName: 'Zed', netPay: 100 });
    await assert.rejects(startPayRun({ db, service, orgId: 'orgA', makerId: 'a' }),
        (err) => err.statusCode === 422 && err.details.skipped[0].reason === 'no approved bank details');
    assert.equal(statusOf(db, 'X'), 'Generated');
});

test('the page has a real 1-click payment, and a person still approves it', () => {
    const page = fs.readFileSync(new URL('../admin-payroll-documents.html', import.meta.url), 'utf8');
    assert.ok(page.includes("payApi('/api/payroll/disburse/pay-run', 'POST')"));
    assert.ok(page.includes('/approve`') && page.includes('/execute`'), 'approve then send');
    assert.ok(page.includes('/cancel`'));
    assert.ok(!page.includes('makerId:') && !page.includes('checkerId:'), 'who approves comes from the sign-in, not a box');
    const routes = fs.readFileSync(new URL('../routes/payroll.js', import.meta.url), 'utf8');
    assert.ok(routes.includes("router.post('/disburse/pay-run', payrollController.startSalaryPayRun);"));
});
