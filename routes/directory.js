const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { orgDocs } = require('../config/tenant');
const { verifyToken, requireOrg } = require('../middleware/authMiddleware');

router.use(verifyToken);
router.use(requireOrg);

/**
 * The people directory: who works here, for messaging, @mentions and team lists.
 *
 * Employees can no longer read colleagues' full records in Firestore (those hold PAN, salary,
 * phone, address - DPDP data minimisation). This returns only what a colleague needs to see:
 * name, work email, role, designation, department and reporting manager. Nothing else leaves
 * the server, whatever the caller's role.
 */
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const first = (...vals) => { for (const v of vals) { const s = str(v); if (s) return s; } return ''; };

function toEntry(u) {
    const job = u.jobDetails || {};
    return {
        id: u.id,
        name: first(u.name, u.displayName, u.fullName),
        email: first(u.email),
        role: first(u.role),
        designation: first(u.designation, job.designation, job.designationCode),
        department: first(u.department, u.departmentName, u.departmentId, job.departmentCode),
        departmentId: first(u.departmentId),
        managerId: first(u.managerId, u.reportingManagerId, u.managers && u.managers.l1ManagerId)
    };
}

// GET /api/directory            - everyone in the caller's organization
// GET /api/directory?department=X - only that department
router.get('/', async (req, res) => {
    try {
        const users = await orgDocs(rawCollection, 'users', req.user.orgId, 5000);
        const dept = str(req.query.department).toLowerCase();
        let people = users
            .filter(u => u.isActive !== false && !/^platform/i.test(str(u.role)))
            .map(toEntry)
            .filter(p => p.name || p.email);
        if (dept) people = people.filter(p => p.department.toLowerCase() === dept || p.departmentId.toLowerCase() === dept);
        people.sort((a, b) => a.name.localeCompare(b.name));
        res.json({ success: true, people });
    } catch (err) {
        logger.error(`[directory] ${err.message}`);
        res.status(500).json({ success: false, error: 'Could not load the directory' });
    }
});

module.exports = router;
module.exports.toEntry = toEntry;
