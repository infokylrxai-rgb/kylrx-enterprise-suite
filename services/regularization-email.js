/**
 * Emails an employee when their attendance regularization is approved or rejected.
 *
 * Every place a decision is made calls this after the decision is saved: HR/admin
 * (/api/attendance-admin), the older /api/data route, the central approvals queue, and
 * managers, whose pages decide in the browser and then call
 * POST /api/notify/regularization/:id/decision. One email per request: the request records
 * that it was sent (decisionEmail), so a second call does nothing. A failed email never undoes
 * the decision; it is recorded on the request instead.
 */
const { db, rawCollection } = require('../config/firebase');
const logger = require('../utils/logger');

function emailDeliveryAvailable() {
    return !process.env.KYLRX_LOCAL_DB && Boolean((process.env.SMTP_USER && process.env.SMTP_PASS) || process.env.RESEND_API_KEY);
}

// the employee's email: their users record by account id, else by employee number in the org
async function employeeEmail(orgId, employeeId) {
    if (!employeeId) return null;
    try {
        const byId = await db.collection('users').doc(String(employeeId)).get();
        if (byId.exists && (!orgId || byId.data().orgId === orgId) && byId.data().email) return { email: byId.data().email, name: byId.data().name || '' };
        if (orgId) {
            const q = await db.collection('users').where('orgId', '==', orgId).where('employeeId', '==', String(employeeId)).limit(1).get();
            if (!q.empty && q.docs[0].data().email) return { email: q.docs[0].data().email, name: q.docs[0].data().name || '' };
        }
    } catch (err) {
        logger.warn(`[REGULARIZATION EMAIL] could not look up ${employeeId}: ${err.message}`);
    }
    return null;
}

/**
 * @param {object} p
 * @param {string} p.orgId
 * @param {string} p.requestId   attendance_regularizations document id
 * @param {object} p.reg         the request as saved (employeeId, employeeName, date, type...)
 * @param {'approve'|'reject'} p.decision
 * @param {string} [p.note]      the approver's comment (shown on a rejection)
 * @param {string} [p.decidedBy] who decided, for the email
 */
async function emailRegularizationDecision({ orgId, requestId, reg, decision, note, decidedBy }) {
    const ref = requestId ? rawCollection('attendance_regularizations').doc(String(requestId)) : null;
    try {
        if (reg && reg.decisionEmail && reg.decisionEmail.sent) return { sent: false, reason: 'already sent' };
        const to = await employeeEmail(orgId, reg && reg.employeeId);
        if (!to) return record(ref, { sent: false, reason: 'no email on the employee record' });
        if (!emailDeliveryAvailable()) return record(ref, { sent: false, reason: 'no email provider configured' });
        const approved = decision === 'approve';
        const when = reg.date || 'the requested date';
        const subject = approved ? `Your attendance regularization for ${when} is approved` : `Your attendance regularization for ${when} was not approved`;
        const lines = [
            `Dear ${to.name || reg.employeeName || 'colleague'},`,
            '',
            approved
                ? `Your attendance regularization for ${when}${reg.type ? ` (${reg.type})` : ''} has been approved${decidedBy ? ` by ${decidedBy}` : ''}. Your attendance record has been updated.`
                : `Your attendance regularization for ${when}${reg.type ? ` (${reg.type})` : ''} was rejected${decidedBy ? ` by ${decidedBy}` : ''}.${note ? `\n\nReason: ${note}` : ''}`,
            '',
            'You can see it under Attendance in the employee portal.'
        ];
        const { sendEmail } = require('../utils/email');
        const info = await sendEmail({ to: to.email, subject, text: lines.join('\n') });
        return record(ref, { sent: true, to: to.email, provider: info && info.provider });
    } catch (err) {
        logger.warn(`[REGULARIZATION EMAIL] ${requestId || ''}: ${err.message}`);
        return record(ref, { sent: false, reason: err.message });
    }
}

async function record(ref, result) {
    if (ref) {
        try { await ref.set({ decisionEmail: { ...result, at: new Date().toISOString() } }, { merge: true }); }
        catch (err) { logger.warn(`[REGULARIZATION EMAIL] could not record the result: ${err.message}`); }
    }
    return result;
}

module.exports = { emailRegularizationDecision };
