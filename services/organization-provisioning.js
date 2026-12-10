/**
 * Creates a company (tenant) and its first Super Admin, in one place.
 *
 * Used by the platform owner's Add company page (routes/platform.js) and by the public
 * sign-up (controllers/authController.registerOrganization, closed by default), so both
 * write exactly the same organization, profile and counter documents.
 *
 * Order matters and is kept from the original sign-up:
 *   1. reserved and existing organization ids are refused before any login is created;
 *   2. the login is created (or, for the platform owner only, an existing login that belongs
 *      to no company is adopted);
 *   3. claims are set, then the documents are written in one transaction;
 *   4. on any failure the login is rolled back: a created one is deleted, an adopted one gets
 *      its previous claims back.
 */
const crypto = require('crypto');
const { admin, db: defaultDb } = require('../config/firebase');
const { RESERVED_ORG_IDS, ownerOrgId, tenantStorage } = require('../config/tenant');
const logger = require('../utils/logger');

class ProvisionError extends Error {
    constructor(status, message, code) {
        super(message);
        this.name = 'ProvisionError';
        this.status = status;
        if (code) this.code = code;
    }
}

/** "Acme Traders" -> "org_acme_traders" (the id the public sign-up has always used) */
function orgIdFor(companyName) {
    return `org_${String(companyName || '').replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()}`;
}

/** A strong one-time password: 18 characters with upper, lower, digit and symbol */
function generatePassword() {
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%*?-'];
    const all = sets.join('');
    const pick = (s) => s[crypto.randomInt(s.length)];
    const chars = sets.map(pick);
    while (chars.length < 18) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
}

/**
 * The company an existing login already belongs to, from its claims or its profile. A profile
 * with no orgId is an older record of the original company (ownerOrgId), so it counts as
 * belonging somewhere: only a login with no company claim and no profile at all is free.
 */
async function companyOfLogin(db, user) {
    const claimed = user.customClaims && user.customClaims.orgId;
    if (claimed) return claimed;
    const profile = await db.collection('users').doc(user.uid).get();
    return profile.exists ? ownerOrgId(profile.data()) : null;
}

/**
 * @param {object} input
 * @param {string} input.fullName       the admin's name
 * @param {string} input.email          the admin's login email
 * @param {string} input.password       the admin's first password
 * @param {object} input.organization   { displayName, legalName, ... } as the sign-up form sends
 * @param {boolean} [input.adoptExistingLogin] give an existing login with no company this one
 * @param {object} [deps]               { auth, db, timestamp } - tests inject fakes
 * @returns {Promise<{ uid: string, orgId: string, adopted: boolean }>}
 */
function provisionOrganization(input = {}, deps = {}) {
    // A platform-level action: run outside the caller's company scope. Inside it, another
    // company's profile reads as missing (config/tenant.js read scoping), which would make a
    // login that belongs to that company look free to adopt.
    return tenantStorage.exit(() => provisionUnscoped(input, deps));
}

async function provisionUnscoped(input = {}, deps = {}) {
    const { fullName, email, password, organization = {}, adoptExistingLogin = false } = input;
    const officialEmail = String(email || '').trim().toLowerCase();
    const name = String(fullName || '').trim();
    const legalName = String(organization.legalName || '').trim();
    const displayName = String(organization.displayName || '').trim();

    if (!name || !officialEmail || !password || !(legalName || displayName)) {
        throw new ProvisionError(400, 'Name, email, password and company name are required');
    }
    if (String(password).length < 8) {
        throw new ProvisionError(400, 'Password must be at least 8 characters long');
    }

    const orgId = orgIdFor(displayName || legalName);
    // Default/fallback tenants own legacy data and dev defaults; nobody may register as one
    if (RESERVED_ORG_IDS.has(orgId)) {
        throw new ProvisionError(409, `The organization name "${displayName || legalName}" is reserved. Please choose another name.`);
    }
    const auth = deps.auth || (admin.apps.length ? admin.auth() : null);
    const db = deps.db || defaultDb;
    if (!auth) throw new ProvisionError(503, 'Firebase Admin SDK is not configured on the server');
    const now = deps.timestamp || (() => admin.firestore.FieldValue.serverTimestamp());

    const orgRef = db.collection('organizations').doc(orgId);
    let uid;
    let created = false;
    let adopted = false;
    let previousClaims = null;
    try {
        // Refuse to take over an organization that another account already owns
        const existingOrg = await orgRef.get();
        if (existingOrg.exists) {
            throw new ProvisionError(409, `An organization named "${displayName || legalName}" is already registered`);
        }

        try {
            const userRecord = await auth.createUser({ email: officialEmail, password: String(password), displayName: name });
            uid = userRecord.uid;
            created = true;
        } catch (authErr) {
            if (authErr.code === 'auth/email-already-exists' && adoptExistingLogin) {
                const existing = await auth.getUserByEmail(officialEmail);
                const company = await companyOfLogin(db, existing);
                if (company) {
                    throw new ProvisionError(409, `${officialEmail} already belongs to another company (${company}). Use a different email for this company's admin.`, 'email-in-other-company');
                }
                previousClaims = existing.customClaims || {};
                await auth.updateUser(existing.uid, { password: String(password), displayName: name, disabled: false });
                uid = existing.uid;
                adopted = true;
            } else if (authErr.code === 'auth/email-already-exists') {
                throw new ProvisionError(409, 'An account with this official email already exists. Please log in.', 'auth/email-already-in-use');
            } else if (authErr.code === 'auth/invalid-email' || authErr.code === 'auth/invalid-password') {
                throw new ProvisionError(400, authErr.message);
            } else {
                throw authErr;
            }
        }

        // Set claims straight away so the onUserCreated Cloud Function sees them and skips
        await auth.setCustomUserClaims(uid, { role: 'super_admin', super_admin: true, orgId });

        const ts = now();
        const o = organization;
        const field = (v) => String(v || '').trim();
        const corpAddress = field(o.corporateAddress) || field(o.registeredAddress);
        const logoUrl = field(o.logoUrl) || 'https://kylrx.ai/logo.jpg';

        // Firestore retries silently when the project quota is exhausted, so cap the wait
        // and fail cleanly (rolling back the login below) instead of hanging the request
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err = new Error('FIRESTORE_TIMEOUT');
                err.code = 'firestore-timeout';
                reject(err);
            }, 20000);
        });

        await Promise.race([timeout, db.runTransaction(async (tx) => {
            const orgSnap = await tx.get(orgRef);
            // Only an org doc created for this same user (e.g. by the Cloud Function) may be merged into
            if (orgSnap.exists && orgSnap.data().creatorUid !== uid && orgSnap.data().createdBy !== uid) {
                const conflict = new Error('ORG_EXISTS');
                conflict.code = 'org-exists';
                throw conflict;
            }

            tx.set(db.collection('users').doc(uid), {
                uid,
                name,
                displayName: name,
                email: officialEmail,
                company: displayName || legalName,
                role: 'super_admin',
                superAdmin: true,
                orgId,
                departmentId: 'executive',
                department: 'Executive Leadership',
                designation: 'CEO & Founder',
                status: 'active',
                createdAt: ts,
                updatedAt: ts
            }, { merge: true });

            tx.set(orgRef, {
                // Exact 21 attributes matching PRD and Templates.xlsx
                Legal_Name: legalName,
                Display_Name: displayName,
                Organization_Type: field(o.organizationType),
                Industry: field(o.industry),
                Website: field(o.website),
                Official_Email: officialEmail,
                Official_Phone: field(o.officialPhone),
                Country: field(o.country) || 'India',
                State: field(o.state),
                City: field(o.city),
                PIN_Code: field(o.pinCode),
                Registered_Address: field(o.registeredAddress),
                Corporate_Address: corpAddress,
                Time_Zone: field(o.timezone) || 'Asia/Kolkata',
                Currency: field(o.currency) || 'INR',
                Financial_Year_Start: field(o.financialYearStart) || '04-01',
                PAN: field(o.pan).toUpperCase(),
                TAN: field(o.tan).toUpperCase(),
                CIN_or_LLPIN: field(o.cinOrLlpin).toUpperCase(),
                GSTIN: field(o.gstin).toUpperCase(),
                Logo_URL: logoUrl,

                // Normalized camelCase mirrors for client interoperability
                legalName,
                displayName,
                organizationType: field(o.organizationType),
                industry: field(o.industry),
                website: field(o.website),
                officialEmail,
                officialPhone: field(o.officialPhone),
                country: field(o.country) || 'India',
                state: field(o.state),
                city: field(o.city),
                pinCode: field(o.pinCode),
                registeredAddress: field(o.registeredAddress),
                corporateAddress: corpAddress,
                timezone: field(o.timezone) || 'Asia/Kolkata',
                currency: field(o.currency) || 'INR',
                financialYearStart: field(o.financialYearStart) || '04-01',
                pan: field(o.pan).toUpperCase(),
                tan: field(o.tan).toUpperCase(),
                cinOrLlpin: field(o.cinOrLlpin).toUpperCase(),
                gstin: field(o.gstin).toUpperCase(),
                logoUrl,

                // PRD Governance & Setup State
                orgId,
                orgConfigured: true,
                initialEmployeeIdProvisioned: true,
                createdBy: uid,
                creatorUid: uid,
                creatorEmail: officialEmail,
                createdAt: ts,
                configuredAt: ts,
                updatedAt: ts
            }, { merge: true });

            tx.set(orgRef.collection('counters').doc('employees'), {
                currentSequence: 0,
                prefix: 'EMP',
                padLength: 4,
                nextIdPreview: 'EMP0001',
                initialProvisioned: true,
                orgId,
                initializedAt: ts,
                updatedAt: ts
            }, { merge: true });
        })]).finally(() => clearTimeout(timer));

        logger.info(`Organization provisioned: ${orgId} by ${uid}${adopted ? ' (existing login adopted)' : ''}`);
        return { uid, orgId, adopted };
    } catch (error) {
        // Roll back the login so the person can retry with the same email
        if (uid && created) {
            await auth.deleteUser(uid).catch((e) => logger.error(`Provisioning rollback failed for ${uid}: ${e.message}`));
        } else if (uid && adopted) {
            await auth.setCustomUserClaims(uid, previousClaims).catch((e) => logger.error(`Provisioning rollback failed for ${uid}: ${e.message}`));
        }
        if (error instanceof ProvisionError) throw error;
        if (error.code === 'org-exists') {
            throw new ProvisionError(409, 'This organization is already registered');
        }
        if (error.code === 'firestore-timeout' || error.code === 8 || /quota|RESOURCE_EXHAUSTED/i.test(error.message)) {
            logger.error(`Organization provisioning failed for ${orgId}: Firestore unavailable (${error.message})`);
            throw new ProvisionError(503, 'The database is temporarily unavailable (Firestore quota exceeded or not responding). No account was created - please try again later.');
        }
        throw error;
    }
}

module.exports = { provisionOrganization, generatePassword, orgIdFor, ProvisionError };
