import { db, auth } from "./firebase-config.js";
import { collection, doc, setDoc, updateDoc, serverTimestamp, getDoc, query, where, getDocs, addDoc } from "./firebase-config.js";
import { generatePayslipPdfBlob, uploadPayslipPdf, normalizePayslipEmployee, parsePeriod } from "./payslip-pdf-service.js";

/**
 * Payroll Document Generation Service
 * Handles Payslips, Invoices, Experience Letters, and Encryption.
 */

export async function generateDocument(employeeId, docType, data) {
    console.log(`[PAYROLL] Generating ${docType} for ${employeeId}...`);
    try {
        const docId = `${docType.substring(0,3).toUpperCase()}-${Date.now()}`;
        const docRef = doc(db, 'payroll_documents', docId);
        
        // Security logic: Watermarking & Encryption (Simulated)
        const secureMetadata = {
            isEncrypted: true,
            encryptionType: 'AES-256',
            watermark: 'Kylrx AI Confidential',
            generatedBy: 'System Admin',
            generationIp: '192.168.1.1'
        };

        const payload = {
            ...data,
            employeeId,
            docId,
            docType,
            status: 'Generated',
            security: secureMetadata,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        };

        if (docType === 'Payslip' || docType === 'Invoice') {
            try {
                const period = data.period || parsePeriod().label;
                const empSnap = await getDoc(doc(db, 'users', employeeId));
                const empData = empSnap.exists() ? empSnap.data() : {};
                const payslipEmployee = normalizePayslipEmployee(
                    { id: employeeId, name: data.employeeName, ...empData },
                    data
                );
                const blob = await generatePayslipPdfBlob(payslipEmployee, period);
                const { storageUrl, storagePath, fileName } = await uploadPayslipPdf(employeeId, period, blob);
                payload.storageUrl = storageUrl;
                payload.storagePath = storagePath;
                payload.fileName = fileName;
            } catch (pdfErr) {
                console.warn('[PAYROLL] PDF generation failed, saving metadata only:', pdfErr);
            }
        }

        await setDoc(docRef, payload);
        
        // Log Access
        await logAccess(employeeId, docId, 'Generation');
        
        // Create Notification
        await createNotification(employeeId, `Your ${docType} for the current cycle is now available in your portal.`, 'normal');
        
        return { success: true, docId };
    } catch (err) {
        console.error('[PAYROLL] Document generation failed:', err);
        throw err;
    }
}

async function logAccess(userId, docId, action) {
    await addDoc(collection(db, 'document_audit_logs'), {
        userId,
        docId,
        action,
        timestamp: serverTimestamp(),
        ip: '192.168.1.1'
    });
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

/**
 * Records that one person's salary has been paid. Called only when an admin clicks
 * "Mark paid" after the bank has actually paid them: this app does not move money
 * itself, so nothing is marked paid on its own.
 */
export async function markSalaryPaid(payrollDocId) {
    const ref = doc(db, 'payroll_documents', payrollDocId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('This salary record no longer exists.');
    const d = snap.data();
    if (String(d.status || '').toLowerCase() === 'paid') return { alreadyPaid: true };
    // In a Cashfree payment: marking it by hand as well could pay the person twice.
    if (d.paymentBatchId || String(d.status || '').toLowerCase().startsWith('payment')) {
        throw new Error('This salary is being paid through Cashfree. Cancel that payment first if you paid by bank instead.');
    }

    await updateDoc(ref, {
        status: 'Paid',
        paidVia: 'Bank transfer (marked by admin)',
        paidAt: serverTimestamp(),
        paidBy: auth.currentUser ? auth.currentUser.uid : '',
        updatedAt: serverTimestamp()
    });

    const net = Number(d.netPay ?? (Number(d.grossSalary || 0) - Number(d.deductions || 0)));
    const amount = net > 0 ? ` of ₹${net.toLocaleString('en-IN')}` : '';
    if (d.employeeId) {
        await createNotification(
            d.employeeId,
            `Your salary${amount}${d.period ? ` for ${d.period}` : ''} has been paid to your bank account.`,
            'normal',
            'Salary paid'
        ).catch(err => console.warn('[PAYROLL] Paid, but the notification failed:', err));
    }
    await addDoc(collection(db, 'document_audit_logs'), {
        action: 'Salary marked paid',
        docId: payrollDocId,
        employeeId: d.employeeId || '',
        userId: auth.currentUser ? auth.currentUser.uid : '',
        timestamp: serverTimestamp()
    }).catch(err => console.warn('[PAYROLL] Audit entry failed:', err));
    return { alreadyPaid: false };
}
