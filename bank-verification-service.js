import { db, auth } from "./firebase-config.js";
import { doc, setDoc, updateDoc, serverTimestamp, collection, addDoc, getDoc, query, where, getDocs } from "./firebase-config.js";

/**
 * Bank Verification Workflow Service
 */
/**
 * @param {object} [opts]
 * @param {boolean} [opts.change] the employee is changing an already-approved account: it goes
 *   back to Bank Verifications as "Resubmitted", marked as a change, and the approved account
 *   is kept (approvedAccount) until the new one is approved.
 */
export async function submitBankDetails(employeeId, details, { change = false } = {}) {
    console.log(`[BANK] Submitting details for ${employeeId}...`);
    try {
        const verificationRef = doc(db, 'bank_verifications', employeeId);
        let changeFields = {};
        if (change) {
            const prev = await getDoc(verificationRef);
            const p = prev.exists() ? prev.data() : {};
            changeFields = {
                changeRequested: true,
                approvedAccount: { bankName: p.bankName || '', accountNum: p.accountNum || '', routingCode: p.routingCode || p.ifsc || '' }
            };
        }
        await setDoc(verificationRef, {
            ...details,
            ...changeFields,
            employeeId,
            status: change ? 'Resubmitted' : 'Under Review',
            submittedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        }, { merge: true });

        // Add to audit log
        await addDoc(collection(db, 'audit_logs'), {
            action: 'BANK_SUBMISSION',
            employeeId,
            performedBy: employeeId,
            timestamp: serverTimestamp(),
            details: 'Bank verification details submitted for review.'
        });

        // Notify Admin (Mock)
        await createNotification('admin', `New bank verification submitted by ${employeeId}`, 'high');
        
        return { success: true };
    } catch (err) {
        console.error('[BANK] Submission failed:', err);
        throw err;
    }
}

export async function processBankApproval(employeeId, action, adminId, reason = '') {
    console.log(`[BANK] Processing ${action} for ${employeeId} by ${adminId}...`);
    try {
        const verificationRef = doc(db, 'bank_verifications', employeeId);
        const status = action === 'approve' ? 'Approved' : 'Rejected';

        // Retrieve the bank verification data
        const verificationSnap = await getDoc(verificationRef);
        const vData = verificationSnap.exists() ? verificationSnap.data() : {};

        // A rejected account change puts the previously approved account back, still approved;
        // an approved change makes the new account the approved one.
        const changeOutcome = vData.changeRequested
            ? (action === 'approve'
                ? { changeRequested: false, approvedAccount: null }
                : { ...(vData.approvedAccount || {}), changeRequested: false, approvedAccount: null, lastChangeRejected: reason || 'Rejected' })
            : {};
        await updateDoc(verificationRef, {
            status: vData.changeRequested && action !== 'approve' ? 'Approved' : status,
            adminFeedback: reason,
            reviewedBy: adminId,
            reviewedAt: serverTimestamp(),
            ...changeOutcome
        });

        // Audit Log
        await addDoc(collection(db, 'audit_logs'), {
            action: action === 'approve' ? 'BANK_APPROVAL' : 'BANK_REJECTION',
            employeeId,
            performedBy: adminId,
            timestamp: serverTimestamp(),
            details: action === 'approve' ? 'Bank details approved.' : `Bank details rejected. Reason: ${reason}`
        });

        if (action === 'approve') {
            await syncToPayroll(employeeId);

            // Approving bank details pays nobody; salaries are marked paid only on the
            // Pay salaries tab, after the bank has paid.
            await createNotification(
                employeeId,
                'Your bank details have been approved. Your salary will be paid to this account.',
                'normal',
                'Bank details approved'
            );
        } else {
            // If rejected, notify employee
            await createNotification(
                employeeId,
                `Your bank details were not approved. Reason: ${reason}`,
                'normal',
                'Bank details not approved'
            );
        }

        return { success: true };
    } catch (err) {
        console.error('[BANK] Approval process failed:', err);
        throw err;
    }
}

async function syncToPayroll(employeeId) {
    const verificationSnap = await getDoc(doc(db, 'bank_verifications', employeeId));
    if (verificationSnap.exists()) {
        const details = verificationSnap.data();
        const payrollRef = doc(db, 'payroll_profiles', employeeId);
        await setDoc(payrollRef, {
            bankName: details.bankName,
            accountNumber: details.accountNum,
            routingCode: details.routingCode,
            bankVerificationStatus: 'Verified',
            lastUpdated: serverTimestamp()
        }, { merge: true });
        console.log(`[BANK] Successfully synced to payroll for ${employeeId}`);
    }
}

async function createNotification(target, message, priority, title = 'Notification') {
    await addDoc(collection(db, 'notifications'), {
        target,
        targetUid: target,
        title,
        text: message,
        message,
        priority,
        read: false,
        timestamp: serverTimestamp()
    });
}
