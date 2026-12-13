/**
 * Platform owner console: create companies (tenants) and see which exist.
 *
 * Who is the platform owner: only the login whose email is PLATFORM_OWNER_EMAIL
 * (info.kylrxai@gmail.com). The check looks that login up in Firebase Authentication and
 * compares its account id with the verified token's: an email typed into a profile, a role or
 * a claim grants nothing, so no company Super Admin can make themselves the owner. The login
 * must have a verified email and not be disabled; if it cannot be found, nobody is the owner.
 *
 *   GET  /api/platform/me          is the caller the owner
 *   GET  /api/platform/companies   every company, with its admin and number of people
 *   POST /api/platform/companies   { companyName, adminName, adminEmail } -> new company + Super Admin
 *   POST /api/platform/companies/:orgId/password-reset   checks and records a reset email for that company's admin
 *   POST /api/platform/companies/:orgId/status   { status: active | disabled | removed } switch a company off or on
 *   POST /api/platform/companies/:orgId/delete   { confirm: "DELETE <id>" } erase a removed company for good
 */
const express = require('express');
const router = express.Router();
const { verifyToken, clearOrgStatusCache } = require('../middleware/authMiddleware');
const { admin } = require('../config/firebase');
const { tenantStorage, RESERVED_ORG_IDS } = require('../config/tenant');
const { deleteOrganizationData, DeletionError } = require('../services/organization-deletion');
const { provisionOrganization, generatePassword, orgIdFor, ProvisionError } = require('../services/organization-provisioning');
const logger = require('../utils/logger');

const PLATFORM_OWNER_EMAIL = 'info.kylrxai@gmail.com';

router.use(verifyToken);

// The verified token's account id only. req.user also carries the profile document's fields,
// and a profile's `uid` or `email` can be edited by a company admin, so neither is used.
const uidOf = (req) => String((req.user && req.user.id) || '');

// Firebase Authentication (tests swap in a fake)
let ownerAuth = () => (admin.apps.length ? admin.auth() : null);
let cached = { uid: null, at: 0 };
const CACHE_MS = 5 * 60 * 1000;

/** The owner login's account id, or null when it cannot be confirmed */
async function ownerUid() {
    if (cached.at && Date.now() - cached.at < CACHE_MS) return cached.uid;
    let uid = null;
    try {
        const auth = ownerAuth();
        if (auth) {
            const user = await auth.getUserByEmail(PLATFORM_OWNER_EMAIL);
            if (user && user.emailVerified && !user.disabled) uid = user.uid;
        }
    } catch (err) {
        if (err.code !== 'auth/user-not-found') {
            logger.warn(`[PLATFORM] Could not look up the platform owner: ${err.message}`);
            return null; // not cached: try again on the next request
        }
    }
    cached = { uid, at: Date.now() };
    return uid;
}

async function isPlatformOwner(req) {
    const uid = uidOf(req);
    if (!uid) return false;
    return uid === await ownerUid();
}

async function requirePlatformOwner(req, res, next) {
    if (await isPlatformOwner(req)) return next();
    return res.status(403).json({ success: false, error: 'Only the platform owner can do this.' });
}

// Unscoped database access: companies are platform data, not one company's
function platformDb() {
    return require('../config/firebase').db;
}
const outsideTenant = (fn) => tenantStorage.exit(fn);

router.get('/me', async (req, res) => {
    res.json({ success: true, isOwner: await isPlatformOwner(req) });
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
                    status: ORG_STATUSES.includes(o.platformStatus) ? o.platformStatus : 'active',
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

/**
 * Before the owner page sends a company admin a password reset email. The email address comes
 * from the company record, never from the request, so the owner console cannot be used to send
 * reset emails to anyone else. The email itself is sent by Firebase Authentication from the page,
 * the same way "Forgot Password?" on the sign-in page does; this records who asked, and when.
 */
router.post('/companies/:orgId/password-reset', requirePlatformOwner, async (req, res) => {
    const orgId = String(req.params.orgId || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(orgId)) {
        return res.status(400).json({ success: false, error: 'That is not a company ID.' });
    }
    try {
        const org = await outsideTenant(async () => {
            const snap = await platformDb().collection('organizations').doc(orgId).get();
            return snap.exists ? (snap.data() || {}) : null;
        });
        if (!org) return res.status(404).json({ success: false, error: 'No company has that ID.' });
        const adminEmail = String(org.creatorEmail || org.officialEmail || org.Official_Email || '').trim().toLowerCase();
        if (!adminEmail) {
            return res.status(409).json({ success: false, error: 'This company has no admin email on record, so there is nobody to send it to.' });
        }

        const auth = ownerAuth();
        if (!auth) return res.status(503).json({ success: false, error: 'Sign-in accounts cannot be reached right now. Try again later.' });
        try {
            const login = await auth.getUserByEmail(adminEmail);
            if (login && login.disabled) {
                return res.status(409).json({ success: false, error: `The login for ${adminEmail} is switched off, so a reset email would not help.` });
            }
        } catch (err) {
            if (err.code === 'auth/user-not-found') {
                return res.status(404).json({ success: false, error: `${adminEmail} has no login, so there is no password to reset.` });
            }
            throw err;
        }

        await outsideTenant(() => platformDb().collection('platform_audit').add({
            action: 'PASSWORD_RESET_REQUESTED',
            orgId,
            adminEmail,
            by: uidOf(req),
            at: new Date().toISOString()
        })).catch((e) => logger.error(`[PLATFORM] Audit write failed for reset on ${orgId}: ${e.message}`));
        logger.info(`[PLATFORM] Password reset for the admin of ${orgId} requested by owner ${uidOf(req)}`);
        res.json({ success: true, orgId, adminEmail });
    } catch (err) {
        logger.error(`[PLATFORM] Password reset for ${orgId} failed: ${err.message}`);
        res.status(500).json({ success: false, error: 'Could not prepare the reset email. Nothing was sent.' });
    }
});

/**
 * Switch a company off, remove it, or turn it back on.
 *
 *   disabled  every login in the company is switched off and signed out, and the API refuses
 *             the company's people (middleware/authMiddleware.js) until it is turned back on
 *   removed   the same, and the owner page moves it to "Removed companies". Nothing is erased:
 *             the company's records stay, so it can be restored. Needs { confirm: <company ID> }.
 *   active    turns back on exactly the logins this switched off; a login the company's own
 *             admin had switched off stays off
 *
 * The owner's own company cannot be switched off or removed from here, so the owner cannot
 * lock themselves out.
 */
const ORG_STATUSES = ['active', 'disabled', 'removed'];

router.post('/companies/:orgId/status', requirePlatformOwner, async (req, res) => {
    const orgId = String(req.params.orgId || '');
    const status = String((req.body && req.body.status) || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(orgId)) {
        return res.status(400).json({ success: false, error: 'That is not a company ID.' });
    }
    if (!ORG_STATUSES.includes(status)) {
        return res.status(400).json({ success: false, error: 'Choose active, disabled or removed.' });
    }
    if (status === 'removed' && String((req.body && req.body.confirm) || '') !== orgId) {
        return res.status(400).json({ success: false, error: `To remove this company, type its company ID (${orgId}) exactly.` });
    }
    const auth = ownerAuth();
    if (!auth) return res.status(503).json({ success: false, error: 'Sign-in accounts cannot be reached right now. Try again later.' });

    try {
        const db = platformDb();
        const owner = uidOf(req);
        const found = await outsideTenant(async () => {
            const snap = await db.collection('organizations').doc(orgId).get();
            if (!snap.exists) return null;
            const ownerDoc = await db.collection('users').doc(owner).get();
            const people = await db.collection('users').where('orgId', '==', orgId).get();
            return {
                org: snap.data() || {},
                ownerOrg: ownerDoc.exists ? (ownerDoc.data() || {}).orgId : null,
                uids: people.docs.map((d) => d.id)
            };
        });
        if (!found) return res.status(404).json({ success: false, error: 'No company has that ID.' });
        if (status !== 'active' && found.ownerOrg === orgId) {
            return res.status(409).json({ success: false, error: 'This is your own company. Switching it off would lock you out of this page.' });
        }

        const current = found.org.platformStatus || 'active';
        const switchedOff = Array.isArray(found.org.platformDisabledUids) ? found.org.platformDisabledUids.map(String) : [];
        const now = new Date().toISOString();
        let changed = 0;
        let failed = 0;
        let stillOff = switchedOff;

        // The status first, so the API refuses the company's people at once
        await outsideTenant(() => db.collection('organizations').doc(orgId).set(
            { platformStatus: status, platformStatusAt: now, platformStatusBy: owner }, { merge: true }));
        clearOrgStatusCache(orgId);

        if (status === 'active') {
            const left = [];
            for (const uid of switchedOff) {
                try { await auth.updateUser(uid, { disabled: false }); changed++; } catch (err) {
                    if (err.code === 'auth/user-not-found') continue;
                    failed++; left.push(uid);
                    logger.error(`[PLATFORM] Could not turn login ${uid} of ${orgId} back on: ${err.message}`);
                }
            }
            stillOff = left;
        } else if (current === 'active' || !switchedOff.length) {
            const off = new Set(switchedOff);
            for (const uid of found.uids) {
                if (uid === owner || off.has(uid)) continue;
                try {
                    const login = await auth.getUser(uid);
                    if (login.disabled) continue; // switched off by the company itself: leave it to them
                    await auth.updateUser(uid, { disabled: true });
                    await auth.revokeRefreshTokens(uid).catch(() => {});
                    off.add(uid); changed++;
                } catch (err) {
                    if (err.code === 'auth/user-not-found') continue;
                    failed++;
                    logger.error(`[PLATFORM] Could not switch off login ${uid} of ${orgId}: ${err.message}`);
                }
            }
            stillOff = [...off];
        }

        await outsideTenant(() => db.collection('organizations').doc(orgId).set(
            { platformDisabledUids: stillOff }, { merge: true }));
        await outsideTenant(() => db.collection('platform_audit').add({
            action: status === 'active' ? 'COMPANY_ENABLED' : (status === 'removed' ? 'COMPANY_REMOVED' : 'COMPANY_DISABLED'),
            orgId, from: current, to: status, loginsChanged: changed, loginsFailed: failed, by: owner, at: now
        })).catch((e) => logger.error(`[PLATFORM] Audit write failed for status of ${orgId}: ${e.message}`));
        logger.info(`[PLATFORM] Company ${orgId} set to ${status} by owner ${owner} (${changed} logins changed, ${failed} failed)`);
        res.json({ success: true, orgId, status, loginsChanged: changed, loginsFailed: failed });
    } catch (err) {
        logger.error(`[PLATFORM] Changing status of ${orgId} failed: ${err.message}`);
        res.status(500).json({ success: false, error: 'The company could not be changed. Try again.' });
    }
});

/**
 * Permanently delete a removed company: its logins, every record stamped with it, its files and
 * the company record (services/organization-deletion.js). It cannot be undone, so it needs the
 * company removed first and { confirm: "DELETE <company ID>" }. The original Kylrx companies and
 * the owner's own company are refused. The platform audit log keeps the record that it happened.
 */
let deletionDeps = () => ({
    db: platformDb(),
    auth: ownerAuth(),
    bucket: (() => { try { return admin.apps.length ? admin.storage().bucket() : null; } catch (_) { return null; } })()
});

router.post('/companies/:orgId/delete', requirePlatformOwner, async (req, res) => {
    const orgId = String(req.params.orgId || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(orgId)) {
        return res.status(400).json({ success: false, error: 'That is not a company ID.' });
    }
    if (String((req.body && req.body.confirm) || '') !== `DELETE ${orgId}`) {
        return res.status(400).json({ success: false, error: `To delete this company for good, type DELETE ${orgId} exactly.` });
    }
    if (RESERVED_ORG_IDS.has(orgId)) {
        return res.status(409).json({ success: false, error: 'This is one of the original Kylrx companies and cannot be deleted.' });
    }
    try {
        const owner = uidOf(req);
        const found = await outsideTenant(async () => {
            const db = platformDb();
            const snap = await db.collection('organizations').doc(orgId).get();
            if (!snap.exists) return null;
            const ownerDoc = await db.collection('users').doc(owner).get();
            return { org: snap.data() || {}, ownerOrg: ownerDoc.exists ? (ownerDoc.data() || {}).orgId : null };
        });
        if (!found) return res.status(404).json({ success: false, error: 'No company has that ID.' });
        if (found.ownerOrg === orgId) {
            return res.status(409).json({ success: false, error: 'This is your own company. It cannot be deleted from here.' });
        }
        if (found.org.platformStatus !== 'removed') {
            return res.status(409).json({ success: false, error: 'Remove the company first. Only a removed company can be deleted for good.' });
        }
        const deps = deletionDeps();
        if (!deps.auth) return res.status(503).json({ success: false, error: 'Sign-in accounts cannot be reached right now. Nothing was deleted.' });

        const companyName = found.org.displayName || found.org.legalName || orgId;
        const adminEmail = found.org.creatorEmail || found.org.officialEmail || '';
        const extraUids = Array.isArray(found.org.platformDisabledUids) ? found.org.platformDisabledUids : [];
        const result = await outsideTenant(() => deleteOrganizationData(orgId, { ...deps, keep: [owner], extraUids }));
        clearOrgStatusCache(orgId);

        await outsideTenant(() => platformDb().collection('platform_audit').add({
            action: 'COMPANY_DELETED', orgId, companyName, adminEmail,
            loginsDeleted: result.logins, documentsDeleted: result.documents, collections: result.collections,
            filesDeleted: result.files, by: owner, at: new Date().toISOString()
        })).catch((e) => logger.error(`[PLATFORM] Audit write failed for deleting ${orgId}: ${e.message}`));
        logger.info(`[PLATFORM] Company ${orgId} deleted for good by owner ${owner}: ${result.logins} logins, ${result.documents} documents`);
        res.json({ success: true, orgId, ...result });
    } catch (err) {
        if (err instanceof DeletionError) return res.status(err.status).json({ success: false, error: err.message });
        logger.error(`[PLATFORM] Deleting ${orgId} failed: ${err.message}`);
        res.status(500).json({ success: false, error: 'The delete stopped part-way. The company is still listed as removed; try again to finish it.' });
    }
});

module.exports = router;
module.exports._setDeletionDepsForTests = (fn) => { deletionDeps = fn; };
module.exports.isPlatformOwner = isPlatformOwner;
module.exports.PLATFORM_OWNER_EMAIL = PLATFORM_OWNER_EMAIL;
/** Tests: use a fake Firebase Authentication and forget the cached owner */
module.exports._setOwnerAuthForTests = (fn) => { ownerAuth = fn; cached = { uid: null, at: 0 }; };
