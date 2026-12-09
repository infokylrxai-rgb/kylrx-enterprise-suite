// Single-admin approval: a company with one admin may approve its own salary payment,
// but only when a Super Admin has switched it on, only for admin roles, and only after
// typing the payment total. Off by default. In-memory fakes; no network, no gateway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.NODE_ENV = 'test';
const { PayrollDisbursementService } = require('../services/payroll/payrollDisbursementService.js');
const {
    getApprovalMode, setApprovalMode, canSelfApprove, totalMatches
} = require('../services/payroll/payrollApprovalSettings.js');

function fakeDb() {
    const store = new Map();
    let autoId = 0;
    const docRef = (path) => ({
        id: path.split('/').pop(), path,
        get: async () => ({ exists: store.has(path), data: () => (store.has(path) ? { ...store.get(path) } : undefined) }),
        set: async (data, opts) => { store.set(path, opts && opts.merge ? { ...(store.get(path) || {}), ...data } : { ...data }); },
        update: async (data) => { store.set(path, { ...(store.get(path) || {}), ...data }); },
        collection: (name) => colRef(`${path}/${name}`)
    });
    const colRef = (path) => ({
        doc: (id) => docRef(`${path}/${id ?? 'auto' + (++autoId)}`),
        add: async (data) => { const r = docRef(`${path}/auto${++autoId}`); await r.set(data); return r; },
        where: () => colRef(path),
        get: async () => ({ docs: [], size: 0, forEach: () => {} })
    });
    return {
        store,
        collection: (name) => colRef(name),
        batch: () => { const ops = []; return { set: (ref, data, o) => ops.push(() => ref.set(data, o)), commit: async () => { for (const op of ops) await op(); } }; }
    };
}

const provider = () => ({
    apiVersion: 'v2', environment: 'sandbox',
    getBalance: async () => ({ availableBalance: 1000000 }),
    ensureBeneficiary: async ({ beneficiaryId }) => ({ beneficiaryId }),
    createTransfer: async () => ({ status: 'SUCCESS', utr: 'UTR1' })
});

async function newBatch(service) {
    return service.createDisbursementBatch({
        batchId: 'PAY_1', period: 'December 2026', makerId: 'admin1', orgId: 'orgA',
        employees: [{ employeeId: 'E1', name: 'Asha', netPayable: 50000.4,
            financeDetails: { accountNumber: '123456789012', ifsc: 'HDFC0001234', accountHolderName: 'Asha' } }]
    });
}

test('off by default: the admin who started a payment cannot approve it', async () => {
    const db = fakeDb();
    assert.equal((await getApprovalMode('orgA', db)).singleAdmin, false);
    const service = new PayrollDisbursementService({ db, provider: provider() });
    const batch = await newBatch(service);
    await assert.rejects(
        service.approveDisbursementBatch(batch.batchId, 'admin1', '', 'orgA', { confirmSelfApproval: true, confirmTotal: '50000' }),
        (err) => err.name === 'MakerCheckerViolationError' && err.details.selfApprovalAllowed === false,
        'a request cannot grant itself the exception'
    );
});

test('when allowed, the maker approves by typing the total; a wrong total approves nothing', async () => {
    const db = fakeDb();
    const service = new PayrollDisbursementService({ db, provider: provider() });
    const batch = await newBatch(service);
    const allowed = { allowSelfApproval: true };

    // allowed but not yet confirmed: the page is told it may ask for the total
    await assert.rejects(service.approveDisbursementBatch(batch.batchId, 'admin1', '', 'orgA', allowed),
        (err) => err.name === 'MakerCheckerViolationError' && err.details.selfApprovalAllowed === true);
    await assert.rejects(
        service.approveDisbursementBatch(batch.batchId, 'admin1', '', 'orgA', { ...allowed, confirmSelfApproval: true, confirmTotal: '5000' }),
        /does not match/);
    assert.equal(service._localBatches.get(batch.batchId).status, 'PENDING_APPROVAL', 'still waiting');

    const ok = await service.approveDisbursementBatch(batch.batchId, 'admin1', '', 'orgA',
        { ...allowed, confirmSelfApproval: true, confirmTotal: '₹50,000' });
    assert.equal(ok.status, 'APPROVED');
    assert.equal(ok.batch.checker.selfApproved, true);
    const audit = [...db.store.entries()].find(([p, d]) => p.startsWith('audit_logs/') && d.action === 'DISBURSEMENT_BATCH_APPROVED');
    assert.equal(audit[1].selfApproved, true, 'self-approval is visible in the audit log');
});

test('a second admin still approves normally, and is not marked self-approved', async () => {
    const service = new PayrollDisbursementService({ db: fakeDb(), provider: provider() });
    const batch = await newBatch(service);
    const ok = await service.approveDisbursementBatch(batch.batchId, 'admin2', '', 'orgA');
    assert.equal(ok.batch.checker.selfApproved, false);
});

test('the setting is stored where clients cannot reach it, and only admins may use it', async () => {
    const db = fakeDb();
    await setApprovalMode('orgA', true, { uid: 'sa1', email: 'owner@example.test' }, db);
    assert.equal(db.store.get('organizations/orgA/secure/payroll_approval').singleAdmin, true);
    assert.equal((await getApprovalMode('orgA', db)).singleAdmin, true);
    assert.equal((await getApprovalMode('orgB', db)).singleAdmin, false, 'another company is unaffected');
    await assert.rejects(setApprovalMode('orgA', 'yes', {}, db), /true or false/);

    for (const r of ['Admin', 'Super Admin', 'super_admin', 'SUPER-ADMIN']) assert.equal(canSelfApprove(r), true, r);
    for (const r of ['HRMS', 'hr_admin', 'manager', 'auditor', '', undefined]) assert.equal(canSelfApprove(r), false, String(r));

    assert.equal(totalMatches('1,16,000', 116000), true);
    assert.equal(totalMatches('116000.4', 116000), true);
    assert.equal(totalMatches('', 0), false);
    assert.equal(totalMatches('abc', 0), false);
});

test('the setting is Super Admin only, and the page asks for the total', () => {
    const routes = fs.readFileSync(new URL('../routes/payroll.js', import.meta.url), 'utf8');
    assert.ok(routes.includes("router.post('/payout-account/approval-mode', superAdminOnly, payrollController.setPaymentApprovalMode);"));
    const ctrl = fs.readFileSync(new URL('../controllers/payroll-controller.js', import.meta.url), 'utf8');
    assert.ok(ctrl.includes('allowSelfApproval,') && ctrl.includes('await selfApprovalAllowed(req)'), 'decided on the server');
    const page = fs.readFileSync(new URL('../admin-payroll-documents.html', import.meta.url), 'utf8');
    assert.ok(page.includes('confirmSelfApproval: true, confirmTotal: typed'));
    const account = fs.readFileSync(new URL('../admin-payout-account.html', import.meta.url), 'utf8');
    assert.ok(account.includes('id="singleAdmin"') && account.includes('/api/payroll/payout-account/approval-mode'));
});
