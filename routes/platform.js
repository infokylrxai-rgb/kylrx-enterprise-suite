/**
 * Platform owner console: create companies (tenants) and see which exist.
 *
 * Who is a platform owner: only the account ids listed in the server setting
 * KYLRX_PLATFORM_OWNER_UIDS (comma separated, set in Render). Nothing stored in Firestore
 * grants it, so no company Super Admin - whatever their role or claims - can make
 * themselves an owner or create another company. With the setting empty, nobody is.
 *
 *   GET  /api/platform/me          is the caller an owner (and their account id, to set it up)
 *   GET  /api/platform/companies   every company, with its admin and number of people
 *   POST /api/platform/companies   { companyName, adminName, adminEmail } -> new company + Super Admin
 */
const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/authMiddleware');
const { tenantStorage } = require('../config/tenant');
const { provisionOrganization, generatePassword, orgIdFor, ProvisionError } = require('../services/organization-provisioning');
const logger = require('../utils/logger');

router.use(verifyToken);

const uidOf = (req) => String((req.user && (req.user.uid || req.user.id)) || '');

function ownerUids() {
    return new Set(String(process.env.KYLRX_PLATFORM_OWNER_UIDS || '').split(',').map(s => s.trim()).filter(Boolean));
}

function isPlatformOwner(req) {
    const uid = uidOf(req);
    return Boolean(uid) && ownerUids().has(uid);
}

function requirePlatformOwner(req, res, next) {
    if (isPlatformOwner(req)) return next();
    return res.status(403).json({ success: false, error: 'Only the platform owner can do this.' });
}

// Unscoped database access: companies are platform data, not one company's
function platformDb() {
    return require('../config/firebase').db;
}
const outsideTenant = (fn) => tenantStorage.exit(fn);

router.get('/me', (req, res) => {
    res.json({ success: true, isOwner: isPlatformOwner(req), uid: uidOf(req), configured: ownerUids().size > 0 });
});

router.get('/companies', requirePlatformOwner, async (req, res) => {
    try {
        const companies = await outsideTenant(async () => {
            const db = platformDb();
            const snap = await db.collection('organizations').get();
            const list = await Promise.all(snap.docs.map(async (d) => {
                const o = d.data() || {};
                const people = await db.collection('users').where('orgId', '==', d.id).get();
                const created = o.createdAt && typeof o.createdAt.toDate === 'function' ? o.createdAt.toDate().toISOString() : (o.createdAt || null);
                return {
                    orgId: d.id,
                    name: o.displayName || o.Display_Name || o.legalName || o.name || o.organizationName || d.id,
                    adminEmail: o.creatorEmail || o.officialEmail || o.Official_Email || '',
                    people: people.size,
                    createdAt: typeof created === 'string' ? created : null
                };
            }));
            return list.sort((a, b) => a.name.localeCompare(b.name));
        });
        res.json({ success: true, companies });
    } catch (err) {
        logger.error(`[PLATFORM] Listing companies failed: ${err.message}`);
        res.status(500).json({ success: false, error: 'Could not load the companies.' });
    }
});

router.post('/companies', requirePlatformOwner, async (req, res) => {
    const companyName = String((req.body && req.body.companyName) || '').trim().slice(0, 120);
    const adminName = String((req.body && req.body.adminName) || '').trim().slice(0, 120);
    const adminEmail = String((req.body && req.body.adminEmail) || '').trim().toLowerCase().slice(0, 200);
    if (!companyName || !adminName || !adminEmail) {
        return res.status(400).json({ success: false, error: 'Enter the company name, the admin\'s name and the admin\'s email.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
        return res.status(400).json({ success: false, error: 'Enter a valid email address for the admin.' });
    }
    if (!/[a-zA-Z0-9]/.test(companyName)) {
        return res.status(400).json({ success: false, error: 'The company name needs at least one letter or number.' });
    }

    const temporaryPassword = generatePassword();
    try {
        const result = await provisionOrganization({
            fullName: adminName,
            email: adminEmail,
            password: temporaryPassword,
            organization: { displayName: companyName, legalName: companyName },
            adoptExistingLogin: true
        });
        await outsideTenant(() => platformDb().collection('platform_audit').add({
            action: 'COMPANY_CREATED',
            orgId: result.orgId,
            companyName,
            adminEmail,
            adminUid: result.uid,
            existingLoginAdopted: result.adopted,
            by: uidOf(req),
            at: new Date().toISOString()
        })).catch((e) => logger.error(`[PLATFORM] Audit write failed for ${result.orgId}: ${e.message}`));
        logger.info(`[PLATFORM] Company ${result.orgId} created by owner ${uidOf(req)}`);
        // The password is returned once, to the owner, and is not stored anywhere readable
        res.status(201).json({ success: true, orgId: result.orgId, adminEmail, adopted: result.adopted, temporaryPassword });
    } catch (err) {
        if (err instanceof ProvisionError) return res.status(err.status).json({ success: false, error: err.message, code: err.code });
        logger.error(`[PLATFORM] Creating ${orgIdFor(companyName)} failed: ${err.message}`);
        res.status(500).json({ success: false, error: 'The company could not be created. Nothing was saved.' });
    }
});

module.exports = router;
module.exports.isPlatformOwner = isPlatformOwner;
