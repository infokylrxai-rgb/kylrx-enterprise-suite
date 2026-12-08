const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { verifyToken, requireOrg, seesFullIdentifiers } = require('../middleware/authMiddleware');
const { recordAudit } = require('../services/audit-log');

router.use(verifyToken);
router.use(requireOrg);

/**
 * Full Aadhaar numbers, for admin and HR only.
 *
 * They are kept apart from the employee record, in organizations/{org}/employee_identity, which
 * the Firestore rules close to every browser: only this server (Admin SDK) reads or writes it,
 * after checking the role. The employee record keeps the last 4 digits for everyone else, so
 * managers, auditors and colleagues see it masked. Every save and every look is audit-logged,
 * without the number.
 */
const isValidAadhaar = (d) => /^[2-9]\d{11}$/.test(d);

function adminOrHr(req, res, next) {
    if (seesFullIdentifiers(req.user)) return next();
    return res.status(403).json({ success: false, error: 'Only admin and HR can see or change a full Aadhaar number.' });
}

async function employeeInOrg(orgId, employeeId) {
    for (const name of ['users', 'employees']) {
        const snap = await rawCollection(name).doc(employeeId).get();
        if (snap.exists && snap.data().orgId === orgId) return true;
    }
    return false;
}

const store = (orgId, employeeId) => rawCollection('organizations').doc(orgId).collection('employee_identity').doc(employeeId);

router.get('/aadhaar/:employeeId', adminOrHr, async (req, res) => {
    try {
        const { employeeId } = req.params;
        if (!(await employeeInOrg(req.user.orgId, employeeId))) return res.status(404).json({ success: false, error: 'Employee not found' });
        const snap = await store(req.user.orgId, employeeId).get();
        const number = snap.exists ? String(snap.data().aadhaarNumber || '') : '';
        if (number) await recordAudit(req, 'AADHAAR_VIEWED', { subjectId: employeeId });
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, aadhaarNumber: number });
    } catch (e) {
        logger.error(`[identity] read failed: ${e.message}`);
        res.status(500).json({ success: false, error: 'Could not load the Aadhaar number' });
    }
});

router.put('/aadhaar/:employeeId', adminOrHr, async (req, res) => {
    try {
        const { employeeId } = req.params;
        const digits = String((req.body || {}).aadhaarNumber || '').replace(/\D/g, '');
        if (!isValidAadhaar(digits)) return res.status(400).json({ success: false, error: 'An Aadhaar number has 12 digits and does not start with 0 or 1.' });
        if (!(await employeeInOrg(req.user.orgId, employeeId))) return res.status(404).json({ success: false, error: 'Employee not found' });
        await store(req.user.orgId, employeeId).set({
            orgId: req.user.orgId, employeeId, aadhaarNumber: digits, last4: digits.slice(-4),
            updatedAt: new Date().toISOString(), updatedBy: req.user.id
        });
        await recordAudit(req, 'AADHAAR_SAVED', { subjectId: employeeId });
        res.json({ success: true, last4: digits.slice(-4) });
    } catch (e) {
        logger.error(`[identity] save failed: ${e.message}`);
        res.status(500).json({ success: false, error: 'Could not save the Aadhaar number' });
    }
});

module.exports = router;
module.exports.isValidAadhaar = isValidAadhaar;
