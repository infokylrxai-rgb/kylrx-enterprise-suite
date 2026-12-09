const express = require('express');
const router = express.Router();
const kylrxHROS = require('../services/kylrx-hr-os');
const logger = require('../utils/logger');
const { verifyToken, authorize, ADMIN_HR_ROLES } = require('../middleware/authMiddleware');

router.use(verifyToken);

/**
 * GET /api/hr-os/manifest
 * Returns complete OS architecture manifest, 4 pillars, and 6 capabilities
 */
router.get('/manifest', authorize(ADMIN_HR_ROLES), (req, res) => {
    try {
        const manifest = kylrxHROS.getOperatingSystemManifest();
        res.json({
            success: true,
            manifest
        });
    } catch (error) {
        logger.error('[HR-OS API] Error fetching manifest:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * GET /api/hr-os/status
 * Real-time operational health check and metrics
 */
router.get('/status', authorize(ADMIN_HR_ROLES), (req, res) => {
    try {
        const manifest = kylrxHROS.getOperatingSystemManifest();
        res.json({
            success: true,
            system: manifest.system,
            version: manifest.version,
            motto: manifest.motto,
            status: manifest.status,
            activeModulesCount: manifest.modules.count,
            registeredModules: manifest.modules.registered,
            subsystems: manifest.subsystems,
            timestamp: manifest.timestamp
        });
    } catch (error) {
        logger.error('[HR-OS API] Error fetching status:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * GET /api/hr-os/verify-pillars
 * Verifies compliance with Configure Once → Automate Everything → Track Everything → Preserve History
 */
router.get('/verify-pillars', authorize(ADMIN_HR_ROLES), (req, res) => {
    try {
        const verification = kylrxHROS.verifyPillars();
        res.json({
            success: true,
            ...verification
        });
    } catch (error) {
        logger.error('[HR-OS API] Error verifying pillars:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * POST /api/hr-os/event
 * Ingest standardized HR event from ANY module into the central engine
 */
router.post('/event', async (req, res) => {
    try {
        const { eventName, payload, metadata } = req.body;
        if (!eventName) {
            return res.status(400).json({ success: false, error: 'eventName is required' });
        }

        const result = await kylrxHROS.dispatchHREvent(eventName, payload || {}, metadata || {});
        res.json({
            success: true,
            ...result
        });
    } catch (error) {
        logger.error('[HR-OS API] Error dispatching event:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * POST /api/hr-os/lifecycle-demo
 * Executes unified HR lifecycle demonstrating all 6 subsystems operating in tandem
 */
router.post('/lifecycle-demo', authorize('Super Admin'), async (req, res) => {
    try {
        const employeeProfile = req.body || {};
        const result = await kylrxHROS.executeUnifiedHRLifecycle(employeeProfile);
        res.json(result);
    } catch (error) {
        logger.error('[HR-OS API] Error executing unified lifecycle demo:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * POST /api/hr-os/generate-code
 * Generates an employee code via Firebase Admin SDK (bypasses browser 429 rate limit)
 */
const fs = require('fs');
const path = require('path');
const storePath = path.join(__dirname, '..', 'data', 'conversion_store.json');

function readStore() {
    try {
        if (!fs.existsSync(storePath)) {
            const initial = {
                counters: {
                    emp_code_full_time: 1050,
                    emp_code_intern: 205,
                    emp_code_consultant: 500,
                    emp_code_contractor: 8000,
                    emp_code_contracting: 8000
                },
                auditLogs: [],
                users: {}
            };
            fs.mkdirSync(path.dirname(storePath), { recursive: true });
            fs.writeFileSync(storePath, JSON.stringify(initial, null, 2));
            return initial;
        }
        return JSON.parse(fs.readFileSync(storePath, 'utf8'));
    } catch (e) {
        return { counters: {}, auditLogs: [], users: {} };
    }
}

function writeStore(data) {
    try {
        fs.mkdirSync(path.dirname(storePath), { recursive: true });
        fs.writeFileSync(storePath, JSON.stringify(data, null, 2));
    } catch (e) {
        logger.warn('[HR-OS API] Failed writing conversion store:', e);
    }
}

function withTimeout(promise, ms = 1200) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Operation timed out')), ms))
    ]);
}

/**
 * GET /api/hr-os/audit-events
 * Returns recent conversion audit trail
 */
router.get('/audit-events', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const store = readStore();
        res.json({
            success: true,
            events: store.auditLogs || []
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * POST /api/hr-os/generate-code
 * Generates an employee code via resilient sequence engine (immune to 429 quota limits)
 */
router.post('/generate-code', authorize(ADMIN_HR_ROLES), async (req, res) => {
    // Codes follow the organization's own format (Company setup); none is made before it is saved.
    try {
        const { allocateCode } = require('./org-setup');
        const { type, departmentId } = req.body || {};
        const newEmpId = await allocateCode(req.user && req.user.orgId, { type, departmentId });
        res.json({ success: true, newEmpId });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, error: error.message });
        logger.error('[HR-OS API] Error in generate-code:', error);
        res.status(500).json({ success: false, error: 'Could not generate a code. Please try again.' });
    }
});

/**
 * POST /api/hr-os/convert-employee
 * Converts employee role & employment type with instant response and resilient persistence
 */
router.post('/convert-employee', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const { employeeId, targetType, targetRole, targetDept, targetSalary, effectiveDate, targetManager } = req.body;

        if (!employeeId || !targetType) {
            return res.status(400).json({ success: false, error: 'employeeId and targetType are required' });
        }

        // The employee must be in the caller's organization. A new code is given only when the
        // organization's code format shows the employment type (otherwise the code stays the same).
        const orgId = req.user && req.user.orgId;
        const { rawCollection } = require('../config/firebase');
        const { allocateCode, readFormat } = require('./org-setup');
        const subject = await rawCollection('users').doc(String(employeeId)).get();
        if (!orgId || !subject.exists || subject.data().orgId !== orgId) {
            return res.status(404).json({ success: false, error: 'Employee not found in your organization.' });
        }
        const format = await readFormat(orgId);
        if (!format) {
            return res.status(409).json({ success: false, error: 'Set up your employee code format first, on the Company setup page.' });
        }
        let newEmpId = subject.data().employeeId || employeeId;
        if (format.includeType) {
            try {
                newEmpId = await allocateCode(orgId, { type: targetType, departmentId: subject.data().departmentId || undefined });
            } catch (e) {
                return res.status(e.status || 500).json({ success: false, error: e.message });
            }
        }

        const store = readStore();

        // Retrieve existing user data with timeout protection
        let userData = {
            name: req.body.name || 'Staff Member',
            employeeId: employeeId,
            employmentType: 'full-time',
            role: targetRole || 'Staff',
            department: targetDept || 'General',
            salary: targetSalary || '0'
        };

        const { db, admin } = require('../config/firebase');

        try {
            const userSnap = await withTimeout(db.collection('users').doc(employeeId).get(), 1200);
            if (userSnap && userSnap.exists) {
                userData = userSnap.data();
            } else if (store.users && store.users[employeeId]) {
                userData = store.users[employeeId];
            }
        } catch (_) {
            if (store.users && store.users[employeeId]) {
                userData = store.users[employeeId];
            }
        }

        const oldId = userData.employeeId || employeeId;
        const oldType = userData.employmentType || userData.type || 'employee';
        const auditId = `aud_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;

        const auditData = {
            id: auditId,
            employeeId,
            name: userData.name || req.body.name || 'Staff Member',
            oldId,
            newId: newEmpId,
            oldType,
            newType: targetType,
            effectiveDate: effectiveDate || new Date().toISOString().split('T')[0],
            revisedSalary: targetSalary || userData.salary || '0',
            role: targetRole || userData.role || 'Staff',
            department: targetDept || userData.department || 'General',
            manager: targetManager || userData.reportingManager || 'Not specified',
            timestamp: new Date().toISOString()
        };

        // Update local persistent store
        store.auditLogs = store.auditLogs || [];
        store.auditLogs.unshift(auditData);
        if (store.auditLogs.length > 100) store.auditLogs = store.auditLogs.slice(0, 100);

        store.users = store.users || {};
        store.users[employeeId] = {
            ...userData,
            employeeId: newEmpId,
            employmentType: targetType,
            role: targetRole || userData.role,
            department: targetDept || userData.department,
            salary: targetSalary || userData.salary || '0',
            reportingManager: targetManager || userData.reportingManager || '',
            lastConvertedAt: new Date().toISOString()
        };

        writeStore(store);

        // Non-blocking Firestore background sync (never blocks response)
        try {
            withTimeout(db.collection('conversion_audit').add({
                ...auditData,
                timestamp: admin.firestore.FieldValue.serverTimestamp()
            }), 1200).catch(() => {});

            withTimeout(db.collection('users').doc(employeeId).set({
                employeeId: newEmpId,
                employmentType: targetType,
                role: targetRole || userData.role,
                department: targetDept || userData.department,
                departmentName: targetDept || userData.departmentName || targetDept,
                salary: targetSalary || userData.salary || '0',
                reportingManager: targetManager || userData.reportingManager || '',
                conversionHistory: admin.firestore.FieldValue.arrayUnion({
                    from: oldType,
                    to: targetType,
                    oldId,
                    newId: newEmpId,
                    date: effectiveDate || new Date().toISOString().split('T')[0],
                    revisedSalary: targetSalary || '0',
                    timestamp: new Date().toISOString()
                }),
                lastConvertedAt: admin.firestore.FieldValue.serverTimestamp()
            }, { merge: true }), 1200).catch(() => {});
        } catch (_) {}

        // Dispatch to central HR-OS
        try {
            await kylrxHROS.dispatchHREvent('EMPLOYEE_LIFECYCLE_CONVERTED', {
                employeeId,
                name: userData.name,
                oldId,
                newId: newEmpId,
                fromType: oldType,
                toType: targetType,
                role: targetRole,
                salary: targetSalary,
                effectiveDate
            }, { source: 'LifecycleConversionHub', operator: 'SuperAdmin' });
        } catch (_) {}

        res.json({
            success: true,
            message: `Employee ${userData.name || 'profile'} successfully converted to ${targetType}`,
            newEmpId,
            auditId,
            auditData,
            employeeId
        });

    } catch (error) {
        logger.error('[HR-OS API] Error in convert-employee:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;

