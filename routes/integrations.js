const express = require('express');
const router = express.Router();
const recruitmentIntegrationService = require('../services/recruitment-integration-service');
const logger = require('../utils/logger');
const { verifyToken, authorize, ADMIN_HR_ROLES, requireOrg } = require('../middleware/authMiddleware');
const { rawCollection } = require('../config/firebase');

router.use(verifyToken);

/*
 * Recruitment is an optional add-on, not part of the core product: each organization turns it
 * on for itself. The switch used to be one in-memory value for the whole server, on by default
 * and reset at every restart. It is now organizations/{orgId}.integrations.recruitment, off
 * unless the organization's super admin turns it on; pages read it to show or hide recruitment.
 */
async function recruitmentStatus(orgId) {
    const snap = await rawCollection('organizations').doc(orgId).get();
    const r = (snap.exists && snap.data().integrations && snap.data().integrations.recruitment) || {};
    return { enabled: r.enabled === true, updatedAt: r.updatedAt || null, updatedBy: r.updatedBy || null };
}

/**
 * GET /api/integrations/recruitment
 * Returns integration status, pricing (₹10,000/yr), and unbundled notice
 */
router.get('/recruitment', requireOrg, authorize(ADMIN_HR_ROLES, 'Manager'), async (req, res) => {
    try {
        const config = recruitmentIntegrationService.getIntegrationConfig();
        const status = await recruitmentStatus(req.user.orgId);
        res.json({
            success: true,
            integration: { ...config, ...status }
        });
    } catch (error) {
        logger.error('[IntegrationsAPI] Failed to get recruitment integration config:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * POST /api/integrations/recruitment/toggle
 * Enables or disables the ₹10k/yr recruitment integration
 */
router.post('/recruitment/toggle', requireOrg, authorize('Super Admin'), async (req, res) => {
    try {
        const { enabled } = req.body || {};
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, error: 'Field "enabled" (boolean) is required.' });
        }
        const by = req.user.name || req.user.email || req.user.id;
        await rawCollection('organizations').doc(req.user.orgId).set({
            integrations: { recruitment: { enabled, updatedAt: new Date().toISOString(), updatedBy: by } }
        }, { merge: true });
        const updated = { ...recruitmentIntegrationService.getIntegrationConfig(), ...(await recruitmentStatus(req.user.orgId)) };
        res.json({
            success: true,
            message: `Recruitment Flow integration is now ${enabled ? 'enabled' : 'disabled'}.`,
            integration: updated
        });
    } catch (error) {
        logger.error('[IntegrationsAPI] Failed to toggle recruitment integration:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * GET /api/integrations/plans
 * Returns subscription catalog showing General HRMS base plans vs. separate Add-on integrations
 */
router.get('/plans', authorize(ADMIN_HR_ROLES), (req, res) => {
    try {
        const catalog = recruitmentIntegrationService.getPlansCatalog();
        res.json({
            success: true,
            catalog,
            recruitmentAddOnPolicy: {
                annualPrice: 10000,
                currency: 'INR',
                priceDisplay: '₹10,000 / year',
                bundledInGeneralHRMS: false,
                notice: 'Recruitment Flow is maintained as an optional integration add-on at ₹10,000/year and is not included in general HRMS plans.'
            }
        });
    } catch (error) {
        logger.error('[IntegrationsAPI] Failed to get plans catalog:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;
