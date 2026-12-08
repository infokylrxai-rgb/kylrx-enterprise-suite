const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { orgDocs } = require('../config/tenant');
const { verifyToken, authorize, ADMIN_HR_ROLES, requireOrg, seesFullIdentifiers } = require('../middleware/authMiddleware');
const { buildMasterReport } = require('../services/master-report');

router.use(verifyToken);
router.use(requireOrg);

const STATUSES = ['All', 'Active', 'Resigned', 'Exited'];

// GET /api/reports/master?status=Active|Resigned|Exited|All
// Every employee of the caller's organisation with master, job and finance details.
router.get('/master', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const wanted = STATUSES.find(s => s.toLowerCase() === String(req.query.status || 'All').toLowerCase());
        if (!wanted) return res.status(400).json({ success: false, error: `status must be one of ${STATUSES.join(', ')}` });

        const orgRef = rawCollection('organizations').doc(orgId);
        const [users, employees, exits, bankDocs, financeSnap, salarySnap, identitySnap] = await Promise.all([
            orgDocs(rawCollection, 'users', orgId, 5000),
            orgDocs(rawCollection, 'employees', orgId, 5000),
            orgDocs(rawCollection, 'employee_exits', orgId, 5000),
            orgDocs(rawCollection, 'bank_verifications', orgId, 5000),
            orgRef.collection('employee_finance').limit(5000).get(),
            orgRef.collection('salary_structures').limit(10000).get(),
            orgRef.collection('employee_identity').limit(5000).get() // full Aadhaar numbers
        ]);
        const identity = {};
        identitySnap.docs.forEach(d => { identity[d.id] = d.data(); });
        const finance = {};
        financeSnap.docs.forEach(d => { const v = d.data(); finance[v.employeeId || d.id] = v; });
        const bank = {};
        bankDocs.forEach(b => { bank[b.id] = b; });

        const report = buildMasterReport({
            users, employees, exits, bank, finance, identity,
            salaries: salarySnap.docs.map(d => d.data()),
            maskIdentifiers: !seesFullIdentifiers(req.user)
        });
        const rows = wanted === 'All' ? report.rows : report.rows.filter(r => r.status === wanted);
        res.set('Cache-Control', 'no-store');
        res.status(200).json({ success: true, status: wanted, counts: report.counts, data: rows });
    } catch (error) {
        logger.error('[ReportsAPI] Master report failed:', error);
        res.status(500).json({ success: false, error: 'Could not build the master report' });
    }
});

module.exports = router;
