const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { confirmedWrite } = require('../config/firestore-write');
const { orgDocs } = require('../config/tenant');
const { verifyToken, requireOrg } = require('../middleware/authMiddleware');
const audience = require('../services/policy-audience');

/**
 * The signed-in person's policies: those their organization published for everyone, for their
 * department or for their role. Any signed-in member of the organization can use this.
 *
 *   policy_acknowledgments/{policyId}_{userId}   one record per person and policy
 */

router.use(verifyToken);
router.use(requireOrg);

const toIso = (t) => (t && typeof t.toDate === 'function') ? t.toDate().toISOString() : t;

// The person's profile: their users record, found by sign-in id, or by email when the record is
// stored under their employee code
async function profileOf(req) {
    const u = req.user || {};
    if (u.departmentId || u.designation || u.employeeId) return u;
    let snap = await rawCollection('users').where('linkedAuthUid', '==', u.id).limit(1).get();
    if (snap.empty && u.email) snap = await rawCollection('users').where('orgId', '==', u.orgId).where('email', '==', u.email).limit(1).get();
    if (snap.empty || snap.docs[0].data().orgId !== u.orgId) return u;
    return { ...snap.docs[0].data(), id: u.id, orgId: u.orgId, role: u.role };
}

async function myPolicies(req) {
    const person = await profileOf(req);
    const policies = (await orgDocs(rawCollection, 'policies', req.user.orgId))
        .filter(p => p.status !== 'retired')
        .filter(p => audience.appliesTo(p, person));
    return { person, policies };
}

const ackId = (policyId, userId) => `${policyId}_${userId}`;

// GET /api/my-policies
router.get('/', async (req, res) => {
    try {
        const { policies } = await myPolicies(req);
        const acks = await Promise.all(policies.map(p => rawCollection('policy_acknowledgments').doc(ackId(p.id, req.user.id)).get()));
        const data = policies.map((p, i) => ({
            id: p.id,
            title: p.title,
            category: p.category,
            version: p.version,
            text: p.description || '',
            publishedAt: toIso(p.createdAt),
            acknowledgedAt: acks[i].exists && acks[i].data().version === p.version ? toIso(acks[i].data().acknowledgedAt) : null
        })).sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
        res.json({ success: true, policies: data });
    } catch (err) {
        logger.error('[MY-POLICIES] list:', err);
        res.status(500).json({ success: false, error: 'Could not load your policies. Please try again.' });
    }
});

// POST /api/my-policies/:id/acknowledge
router.post('/:id/acknowledge', async (req, res) => {
    try {
        const { person, policies } = await myPolicies(req);
        const policy = policies.find(p => p.id === req.params.id);
        if (!policy) return res.status(404).json({ success: false, error: 'This policy is not one of yours.' });
        const now = new Date().toISOString();
        const name = person.name || person.fullName || person.email || '';
        await confirmedWrite(() => rawCollection('policy_acknowledgments').doc(ackId(policy.id, req.user.id)).set({
            orgId: req.user.orgId,
            policyId: policy.id,
            policyTitle: policy.title,
            version: policy.version,
            userId: req.user.id,
            employeeId: person.employeeId || '',
            name,
            status: 'acknowledged',
            acknowledgedAt: now
        }));
        await rawCollection('policy_audit').add({
            orgId: req.user.orgId,
            type: 'signature',
            employeeName: name,
            action: `Acknowledged "${policy.title}" (v${policy.version})`,
            policyId: policy.id,
            timestamp: now
        }).catch(e => logger.warn('[MY-POLICIES] audit entry not saved:', e.message));
        res.json({ success: true, acknowledgedAt: now });
    } catch (err) {
        logger.error('[MY-POLICIES] acknowledge:', err);
        res.status(500).json({ success: false, error: 'Your acknowledgement was not saved. Please try again.' });
    }
});

module.exports = router;
