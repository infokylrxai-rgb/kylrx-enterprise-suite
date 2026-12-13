const { admin, db } = require('../config/firebase');
const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');

if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is missing');
}
const JWT_SECRET = process.env.JWT_SECRET;

const ALLOWED_ROLES = [
    'auditor',
    'compliance_officer',
    'Super Admin',
    'Admin',
    'Manager',
    'Employee',
    'HRMS',
    'hr_payroll',
    'hr_admin',
    'super_admin',
    'client_executive'
];

// Companies the platform owner switched off or removed (routes/platform.js sets platformStatus).
// Looked up outside any tenant scope and kept for 30 seconds; a failed lookup lets the request
// through, so a database hiccup never locks every company out.
const ORG_STATUS_MS = 30 * 1000;
const orgStatusCache = new Map();
async function orgIsSwitchedOff(orgId) {
    const hit = orgStatusCache.get(orgId);
    if (hit && Date.now() - hit.at < ORG_STATUS_MS) return hit.off;
    try {
        if (!db || typeof db.collection !== 'function') return false;
        const { tenantStorage } = require('../config/tenant');
        const snap = await tenantStorage.exit(() => db.collection('organizations').doc(String(orgId)).get());
        const exists = typeof snap.exists === 'function' ? snap.exists() : snap.exists;
        const status = exists ? ((snap.data() || {}).platformStatus || 'active') : 'active';
        const off = status === 'disabled' || status === 'removed';
        orgStatusCache.set(orgId, { off, at: Date.now() });
        return off;
    } catch (err) {
        logger.warn('Company status lookup failed for ' + orgId + ': ' + err.message);
        return false;
    }
}
/** Forget a company's cached status (after the platform owner changes it), or all of them */
const clearOrgStatusCache = (orgId) => { if (orgId) orgStatusCache.delete(orgId); else orgStatusCache.clear(); };

const verifyToken = async (req, res, next) => {
    try {
        let token;
        let decoded;
        let userId;

        const authHeader = req.headers && (req.headers.authorization || req.headers.Authorization);
        if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
            const candidateToken = authHeader.slice(7).trim();
            if (candidateToken && candidateToken !== 'undefined' && candidateToken !== 'null') {
                token = candidateToken;
            }
        }

        if (!token || token === 'super_admin_dev_token' || token.startsWith('dev_')) {
            // Dev identity is for local development only: in production neither a dev token nor ?role= may
            // stand in for a real login
            if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_IDENTITY === 'true') {
                req.user = {
                    id: 'superadmin_dev',
                    uid: 'superadmin_dev',
                    email: 'superadmin@kylrx.ai',
                    role: req.query.role || 'super_admin',
                    orgId: process.env.DEV_DEFAULT_ORG_ID || 'org_kylrx_ai'
                };
                return next();
            }
            return res.status(401).json({ success: false, error: 'Authentication token required' });
        }

        try {
            // First try to verify as custom JWT
            decoded = jwt.verify(token, JWT_SECRET);
            if (decoded && decoded.type === 'mfa_pending') {
                return res.status(401).json({
                    success: false,
                    error: 'Unauthorized: MFA verification pending. Please verify OTP to obtain access token.',
                    mfaRequired: true
                });
            }
            userId = decoded.id;
        } catch (jwtError) {
            try {
                // Fallback to Firebase ID Token
                if (!admin || !admin.auth) {
                    throw new Error('Firebase Auth not available');
                }
                decoded = await admin.auth().verifyIdToken(token);
                userId = decoded.uid;
            } catch (firebaseError) {
                if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_IDENTITY === 'true') {
                    req.user = {
                        id: 'superadmin_dev',
                        uid: 'superadmin_dev',
                        email: 'superadmin@kylrx.ai',
                        role: req.query.role || 'super_admin',
                        orgId: process.env.DEV_DEFAULT_ORG_ID || 'org_kylrx_ai'
                    };
                    return next();
                }
                logger.error(`Auth Error: Token verification failed for both JWT and Firebase`);
                return res.status(401).json({ success: false, error: 'Token is invalid or expired' });
            }
        }
        
        // Fetch full user details from Firestore
        let userData = {};
        try {
            if (db && typeof db.collection === 'function') {
                const userDoc = await db.collection('users').doc(userId).get();
                const exists = typeof userDoc.exists === 'function' ? userDoc.exists() : userDoc.exists;
                userData = exists ? userDoc.data() : {};
            } else if (admin && admin.firestore && admin.apps && admin.apps.length) {
                const userDoc = await admin.firestore().collection('users').doc(userId).get();
                userData = userDoc.exists ? userDoc.data() : {};
            }
        } catch (dbErr) {
            logger.warn(`Firestore user fetch warning: ${dbErr.message}`);
        }
        
        // Derive role only from verified token or Firestore users doc and compare against explicit allow-list
        // Server-assigned custom claims in the verified token win over the editable profile doc
        const candidateRole = (decoded && decoded.role) || (userData && userData.role);
        const matchedRole = ALLOWED_ROLES.find(
            allowed => typeof candidateRole === 'string' && allowed.toLowerCase() === candidateRole.trim().toLowerCase()
        );
        const effectiveRole = matchedRole || 'Employee';

        const userEmail = ((decoded && decoded.email) || (userData && userData.email) || '').toLowerCase();

        userData = {
            ...userData,
            id: userId,
            email: userEmail,
            // Fall back to the verified token's custom claim when the profile doc lacks it
            orgId: userData.orgId || (decoded && decoded.orgId) || req.tenantOrgId || undefined,
            department: userData.department || 'General Operations',
            managerAssigned: userData.managerAssigned || 'default-manager-queue',
            role: effectiveRole
        };

        // A company the platform owner switched off or removed (routes/platform.js) gets nothing
        if (userData.orgId && await orgIsSwitchedOff(userData.orgId)) {
            return res.status(403).json({
                success: false,
                code: 'org_disabled',
                error: 'Your company’s access to Kylrx AI is switched off. Contact your company admin or Kylrx support.'
            });
        }

        req.user = userData;
        next();
    } catch (error) {
        logger.error(`Auth Error: ${error.message}`);
        return res.status(401).json({ success: false, error: 'Token is invalid or expired' });
    }
};

const ADMIN_HR_ROLES = [
    'Admin',
    'Super Admin',
    'super_admin',
    'HRMS',
    'hr_admin',
    'hr_payroll'
];

// Roles are spelled several ways across the app ('Super Admin', 'super_admin', 'SUPER_ADMIN',
// 'hr_admin' / 'HR Admin'); compare them ignoring case, spaces, underscores and hyphens
const normalizeRole = (role) => String(role || '').toLowerCase().replace(/[\s_-]+/g, '');

/**
 * View-only roles. An auditor may reach any admin route that only READS, and is refused
 * on anything that changes something, whatever role list the route was given.
 *
 * This is method-aware rather than a longer role list because authorize() gates a whole
 * route: adding 'auditor' to ADMIN_HR_ROLES would have handed it every POST, PATCH and
 * DELETE those 68 routes expose. A read-only role has to be enforced per request.
 */
const READ_ONLY_ROLES = ['auditor'];
const READ_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const isReadOnlyRole = (role) => READ_ONLY_ROLES.map(normalizeRole).includes(normalizeRole(role));

const authorize = (...roles) => {
    const flatRoles = roles.flat();
    return (req, res, next) => {
        const allowedRoles = flatRoles.map(normalizeRole);
        const userRole = normalizeRole(req.user && req.user.role);

        // An auditor reaches a reading route even when the route did not name the role,
        // and never reaches a writing one.
        if (isReadOnlyRole(userRole)) {
            if (READ_METHODS.includes(String(req.method || '').toUpperCase())) return next();
            return res.status(403).json({
                success: false,
                error: 'Your access is view-only. Ask an administrator to make this change.',
                code: 'read_only_role'
            });
        }

        if (!allowedRoles.includes(userRole)) {
            return res.status(403).json({
                success: false,
                error: `User role '${req.user ? req.user.role : ''}' is not authorized to access this route`
            });
        }
        next();
    };
};

// Tenant routes need an organization: a verified user without one gets no data
const requireOrg = (req, res, next) => {
    if (req.user && req.user.orgId) return next();
    return res.status(403).json({ success: false, message: 'No organization found for the signed-in user.' });
};

// Admins and HR see bank account, PAN, Aadhaar, UAN and similar numbers in full - on screen and in
// downloads - because they verify them with employees. Everyone else (auditors included) gets them masked.
const seesFullIdentifiers = (user) => ADMIN_HR_ROLES.map(normalizeRole).includes(normalizeRole(user && user.role));

module.exports = { verifyToken, clearOrgStatusCache, authorize, requireOrg, ALLOWED_ROLES, ADMIN_HR_ROLES, READ_ONLY_ROLES, isReadOnlyRole, seesFullIdentifiers };
