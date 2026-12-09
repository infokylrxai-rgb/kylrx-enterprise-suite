'use strict';

/**
 * One-click salary payment, built on the Cashfree disbursement service.
 *
 * The browser sends nothing but "pay": who is paid, how much and to which account are all
 * read here, on the server, from this organisation's own records:
 *   - who and how much: payroll_documents with status "Generated" (a payslip not yet paid)
 *   - where to:         the HR-approved account (payroll_profiles, from Bank Verifications),
 *                       else the imported one (organizations/{org}/employee_finance)
 *
 * Each payslip is claimed in a transaction before the batch is created, so the same payslip
 * can never sit in two payments; the batch still needs a second admin to approve it before
 * any money moves. Payslip status then follows what Cashfree reports:
 *   Generated -> Payment awaiting approval -> Payment processing -> Paid
 * and a failed, reversed or cancelled payment puts the payslip back to "Generated" so it can
 * be paid again.
 */

const PAYABLE = 'Generated';
const AWAITING = 'Payment awaiting approval';
const PROCESSING = 'Payment processing';
const PAID = 'Paid';
const IMPS_LIMIT = 500000;   // IMPS carries at most ₹5 lakh per transfer

class PayRunError extends Error {
    constructor(message, statusCode = 409, details = {}) {
        super(message);
        this.name = 'PayRunError';
        this.statusCode = statusCode;
        this.details = details;
    }
}

function netOf(d) {
    const n = d.netPay !== undefined && d.netPay !== null
        ? Number(d.netPay)
        : Number(d.grossSalary || 0) - Number(d.deductions || 0);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

async function read(ref) {
    try { const s = await ref.get(); return s && s.exists ? (s.data() || {}) : null; } catch (_) { return null; }
}

/**
 * The account to pay. HR-approved details from Bank Verifications are newer than an
 * import, so they win; a record from another organisation is never used.
 */
async function bankAccountFor(db, orgId, employeeId, fallbackName) {
    if (!employeeId) return null;
    const profile = await read(db.collection('payroll_profiles').doc(employeeId));
    if (profile && profile.orgId === orgId && profile.bankVerificationStatus === 'Verified'
        && profile.accountNumber && profile.routingCode) {
        return {
            Account_Holder_Name: profile.accountHolder || profile.accountHolderName || fallbackName || '',
            Bank_Name: profile.bankName || '',
            Account_Number: String(profile.accountNumber),
            IFSC: String(profile.routingCode),
            source: 'Bank Verifications'
        };
    }
    const finance = await read(db.collection('organizations').doc(orgId).collection('employee_finance').doc(employeeId));
    const b = finance && finance.banking;
    if (b && b.accountNumber && b.ifsc) {
        return {
            Account_Holder_Name: b.accountHolderName || fallbackName || '',
            Bank_Name: b.bankName || '',
            Account_Number: String(b.accountNumber),
            IFSC: String(b.ifsc),
            source: 'Smart Onboarding import'
        };
    }
    return null;
}

/** Moves one payslip from "Generated" to this batch; false if someone else got it first. */
async function claim(db, ref, orgId, batchId) {
    const apply = async (get, update) => {
        const d = await get();
        if (!d || d.orgId !== orgId || d.status !== PAYABLE) return false;
        await update({ status: AWAITING, paymentBatchId: batchId, updatedAt: new Date().toISOString() });
        return true;
    };
    if (typeof db.runTransaction === 'function') {
        return db.runTransaction(async (tx) => apply(
            async () => { const s = await tx.get(ref); return s.exists ? s.data() : null; },
            async (data) => tx.update(ref, data)));
    }
    return apply(() => read(ref), (data) => ref.update(data));
}

/** Puts payslips held by this batch back to unpaid. */
async function release(db, payrollDocIds, batchId, reason) {
    for (const id of payrollDocIds) {
        const ref = db.collection('payroll_documents').doc(id);
        const d = await read(ref);
        if (!d || d.paymentBatchId !== batchId || d.status === PAID) continue;
        await ref.update({ status: PAYABLE, paymentBatchId: null, lastPaymentError: reason || null, updatedAt: new Date().toISOString() });
    }
}

/**
 * Builds a payment batch from every unpaid payslip of the organisation.
 * Returns the batch plus the people left out and why.
 */
async function startPayRun({ db, service, orgId, makerId }) {
    if (!db) throw new PayRunError('The database is not available, so no payment was prepared.', 503);
    if (!orgId) throw new PayRunError('Your account has no organization, so no payment was prepared.', 400);
    if (!makerId) throw new PayRunError('Sign in again: the person starting a payment must be known.', 401);

    const snap = await db.collection('payroll_documents').where('orgId', '==', orgId).where('status', '==', PAYABLE).get();
    const docs = (snap.docs || []).map(d => ({ id: d.id, ref: d.ref || db.collection('payroll_documents').doc(d.id), data: d.data() }));
    if (!docs.length) {
        throw new PayRunError('There are no unpaid payslips. Generate this month\'s payslips first.', 409);
    }

    const batchId = `PAY_${Date.now()}`;
    const ready = [];
    const skipped = [];
    for (const p of docs) {
        const name = p.data.employeeName || p.data.employeeId || p.id;
        const net = netOf(p.data);
        if (!(net > 0)) { skipped.push({ name, reason: 'no net pay' }); continue; }
        const bank = await bankAccountFor(db, orgId, p.data.employeeId, p.data.employeeName);
        if (!bank) { skipped.push({ name, reason: 'no approved bank details' }); continue; }
        const check = service.extractBeneficiaryDetails(bank);
        if (!check.isValid) { skipped.push({ name, reason: check.errors.join(', ') }); continue; }
        ready.push({ p, name, net, bank });
    }
    if (!ready.length) {
        throw new PayRunError('Nobody can be paid yet.', 422, { skipped });
    }

    const claimed = [];
    for (const r of ready) {
        if (await claim(db, r.p.ref, orgId, batchId)) claimed.push(r);
        else skipped.push({ name: r.name, reason: 'already being paid' });
    }
    if (!claimed.length) throw new PayRunError('These payslips are already being paid.', 409, { skipped });

    const periods = [...new Set(claimed.map(r => r.p.data.period).filter(Boolean))];
    const channel = claimed.some(r => r.net > IMPS_LIMIT) ? 'NEFT' : 'IMPS';
    let batch;
    try {
        batch = await service.createDisbursementBatch({
            batchId,
            period: periods.join(', ') || new Date().toISOString().slice(0, 7),
            makerId,
            orgId,
            payoutChannel: channel,
            employees: claimed.map(r => ({
                employeeId: r.p.data.employeeId,
                name: r.p.data.employeeName || r.name,
                netPayable: r.net,
                payrollDocId: r.p.id,
                financeDetails: r.bank
            }))
        });
    } catch (err) {
        await release(db, claimed.map(r => r.p.id), batchId, null);
        throw err;
    }
    return { batch, skipped };
}

/**
 * Keeps payslips in step with what the gateway reported for these records.
 * Only a payslip still held by this batch is touched.
 */
async function syncPayslips(db, batch, records) {
    if (!db || !batch || !Array.isArray(records)) return;
    for (const r of records) {
        if (!r || !r.payrollDocId) continue;
        const ref = db.collection('payroll_documents').doc(r.payrollDocId);
        const d = await read(ref);
        if (!d || d.paymentBatchId !== batch.batchId) continue;
        const now = new Date().toISOString();
        if (r.status === 'SUCCESS') {
            if (d.status === PAID) continue;
            await ref.update({ status: PAID, paidVia: 'Cashfree', paidAt: now, utr: r.utr || null, lastPaymentError: null, updatedAt: now });
            if (d.employeeId) {
                await db.collection('notifications').add({
                    orgId: batch.orgId || d.orgId || null,
                    target: d.employeeId, targetUid: d.employeeId,
                    title: 'Salary paid',
                    message: `Your salary of ₹${Number(r.amount || 0).toLocaleString('en-IN')}${d.period ? ` for ${d.period}` : ''} has been paid to your bank account.`,
                    text: `Your salary${d.period ? ` for ${d.period}` : ''} has been paid to your bank account.`,
                    priority: 'normal', read: false, timestamp: now
                }).catch(() => {});
            }
        } else if (r.status === 'FAILURE' || r.status === 'REVERSED') {
            await ref.update({ status: PAYABLE, paymentBatchId: null, lastPaymentError: r.failureReason || r.status, updatedAt: now });
        } else if (r.status === 'PENDING' && d.status !== PROCESSING) {
            await ref.update({ status: PROCESSING, updatedAt: now });
        }
    }
}

module.exports = {
    startPayRun, syncPayslips, release, bankAccountFor, netOf,
    PayRunError, STATUS: { PAYABLE, AWAITING, PROCESSING, PAID }
};
