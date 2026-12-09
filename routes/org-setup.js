const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { db, rawCollection } = require('../config/firebase');
const { confirmedWrite } = require('../config/firestore-write');
const { verifyToken, authorize, requireOrg, ADMIN_HR_ROLES } = require('../middleware/authMiddleware');
const { recordAudit } = require('../services/audit-log');
const C = require('../services/employee-code');

/**
 * Company setup: the employee code format, the organization's departments, and the next
 * employee code. Everything here is limited to the caller's organization.
 *
 *   organizations/{org}.employeeCodeFormat        the format (owner: Super Admin / Admin)
 *   organizations/{org}/counters/employee_codes   last running number handed out
 *   departments/{org}--{slug}                     one record per department, tagged with orgId
 */

router.use(verifyToken);
router.use(requireOrg);

const normalizeRole = (role) => String(role || '').toLowerCase().replace(/[\s_-]+/g, '');
const OWNER_ROLES = ['superadmin', 'admin'];
const isOwner = (user) => OWNER_ROLES.includes(normalizeRole(user && user.role));

function ownerOnly(req, res, next) {
    if (isOwner(req.user)) return next();
    return res.status(403).json({ success: false, error: 'Only the Super Admin can change this.' });
}

const httpError = (status, message) => Object.assign(new Error(message), { status });
const orgRef = (orgId) => rawCollection('organizations').doc(orgId);

function send(res, err, context) {
    if (err.status) return res.status(err.status).json({ success: false, error: err.message });
    logger.error(`[ORG-SETUP] ${context}:`, err);
    return res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' });
}

// Departments live in two places: added here (departments) or imported from the Smart Onboarding
// template (command_centers). Both are listed; only ones added here can be removed here.
const DEPT_COLLECTIONS = ['departments', 'command_centers'];

async function orgDepartments(orgId) {
    const [own, imported] = await Promise.all(DEPT_COLLECTIONS.map(c => rawCollection(c).where('orgId', '==', orgId).limit(500).get()));
    const out = [];
    const seen = new Set();
    [[own, true], [imported, false]].forEach(([snap, removable]) => snap.docs.forEach(doc => {
        const d = doc.data();
        const name = d.departmentName || d.name || doc.id;
        if (seen.has(name.toLowerCase())) return;
        seen.add(name.toLowerCase());
        out.push({ id: doc.id, departmentId: d.departmentId || doc.id, name, code: d.departmentCode || d.unitId || '', removable });
    }));
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function readFormat(orgId) {
    const snap = await orgRef(orgId).get();
    return (snap.exists && snap.data().employeeCodeFormat) || null;
}

/**
 * Hands out the next employee code for this organization, inside a transaction so two admins
 * adding people at the same moment never get the same number. A code already used by any
 * employee record (older data, another tool) is skipped.
 */
async function allocateCode(orgId, { type, departmentId, departmentName } = {}) {
    const counterRef = orgRef(orgId).collection('counters').doc('employee_codes');
    return db.runTransaction(async (tx) => {
        const org = await tx.get(orgRef(orgId));
        const format = org.exists ? org.data().employeeCodeFormat : null;
        if (!format) throw httpError(409, 'Set up your employee code format first, on the Company setup page.');
        let department = null;
        if (format.includeDepartment) {
            if (departmentId) {
                for (const c of DEPT_COLLECTIONS) {
                    const d = await tx.get(rawCollection(c).doc(String(departmentId)));
                    if (d.exists && d.data().orgId === orgId) { department = d.data(); break; }
                }
            } else if (departmentName) {
                for (const c of DEPT_COLLECTIONS) {
                    const q = await tx.get(rawCollection(c).where('orgId', '==', orgId).where('departmentName', '==', String(departmentName)).limit(1));
                    if (!q.empty) { department = q.docs[0].data(); break; }
                }
            } else {
                throw httpError(400, 'Choose a department: your employee code includes it.');
            }
            if (!department) throw httpError(404, 'That department was not found in your organization. Add it on the Company setup page.');
        }
        const counter = await tx.get(counterRef);
        let seq = Math.max(Number(counter.exists ? counter.data().lastNumber || 0 : 0) + 1, format.startAt || 1);
        for (let tries = 0; tries < 25; tries++, seq++) {
            const code = C.formatCode(format, seq, { type, department });
            if (String(seq).length > format.digits) break;
            const [e, u] = await Promise.all([tx.get(rawCollection('employees').doc(code)), tx.get(rawCollection('users').doc(code))]);
            if (e.exists || u.exists) continue;
            tx.set(counterRef, { lastNumber: seq, lastCode: code, updatedAt: new Date().toISOString() }, { merge: true });
            return code;
        }
        throw httpError(409, 'No free employee code left in this format. Add a digit to the running number on the Company setup page.');
    });
}

// GET /api/org-setup - the format, departments and setup state
router.get('/', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const [format, departments] = await Promise.all([readFormat(orgId), orgDepartments(orgId)]);
        res.json({
            success: true,
            codeFormat: format,
            example: format ? C.exampleCode(format) : null,
            departments,
            canEditFormat: isOwner(req.user),
            setupComplete: !!format && departments.length > 0
        });
    } catch (err) { send(res, err, 'load'); }
});

// PUT /api/org-setup/code-format - save the employee code format (Super Admin)
router.put('/code-format', ownerOnly, async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const { format, error } = C.validateFormat(req.body || {});
        if (error) return res.status(400).json({ success: false, error });
        const taken = await rawCollection('organizations').where('employeeCodeFormat.companyCode', '==', format.companyCode).limit(5).get();
        if (taken.docs.some(d => d.id !== orgId)) {
            return res.status(409).json({ success: false, error: `The company code ${format.companyCode} is already used by another organization. Pick another.` });
        }
        const saved = { ...format, updatedAt: new Date().toISOString(), updatedBy: req.user.email || req.user.id || '' };
        await confirmedWrite(() => orgRef(orgId).set({ employeeCodeFormat: saved }, { merge: true }));
        await recordAudit(req, 'EMPLOYEE_CODE_FORMAT_SAVED', { example: C.exampleCode(format) });
        res.json({ success: true, codeFormat: saved, example: C.exampleCode(format) });
    } catch (err) { send(res, err, 'save format'); }
});

// POST /api/org-setup/next-code - the next employee code ({ type, departmentId })
router.post('/next-code', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const b = req.body || {};
        const code = await allocateCode(req.user.orgId, { type: b.type, departmentId: b.departmentId, departmentName: b.departmentName });
        res.json({ success: true, code, newEmpId: code });
    } catch (err) { send(res, err, 'next code'); }
});

// GET /api/org-setup/departments
router.get('/departments', async (req, res) => {
    try {
        res.json({ success: true, departments: await orgDepartments(req.user.orgId) });
    } catch (err) { send(res, err, 'list departments'); }
});

// POST /api/org-setup/departments - add a department ({ name, code })
router.post('/departments', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const { department, error } = C.validateDepartment(req.body || {});
        if (error) return res.status(400).json({ success: false, error });
        const existing = await orgDepartments(orgId);
        if (existing.some(d => d.name.toLowerCase() === department.name.toLowerCase())) {
            return res.status(409).json({ success: false, error: `${department.name} already exists.` });
        }
        if (existing.some(d => String(d.code).toUpperCase() === department.code)) {
            return res.status(409).json({ success: false, error: `The code ${department.code} is already used by another department.` });
        }
        const id = C.departmentId(orgId, department.name);
        const record = {
            orgId,
            departmentId: id,
            departmentName: department.name,
            name: department.name,
            departmentCode: department.code,
            createdAt: new Date().toISOString(),
            createdBy: req.user.email || req.user.id || ''
        };
        await confirmedWrite(() => rawCollection('departments').doc(id).set(record));
        await recordAudit(req, 'DEPARTMENT_CREATED', { name: department.name, code: department.code });
        res.status(201).json({ success: true, department: { id, departmentId: id, name: department.name, code: department.code } });
    } catch (err) { send(res, err, 'add department'); }
});

// DELETE /api/org-setup/departments/:id - only while nobody is in it
router.delete('/departments/:id', authorize(ADMIN_HR_ROLES), async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const ref = rawCollection('departments').doc(String(req.params.id));
        const snap = await ref.get();
        if (!snap.exists || snap.data().orgId !== orgId) return res.status(404).json({ success: false, error: 'Department not found.' });
        const inUse = await rawCollection('users').where('orgId', '==', orgId).where('departmentId', '==', snap.id).limit(1).get();
        if (!inUse.empty) return res.status(409).json({ success: false, error: 'People are still in this department. Move them first.' });
        await confirmedWrite(() => ref.delete());
        await recordAudit(req, 'DEPARTMENT_DELETED', { name: snap.data().departmentName || snap.data().name });
        res.json({ success: true });
    } catch (err) { send(res, err, 'delete department'); }
});

// ── Start fresh (Super Admin): clear test and demo data before going live ───────────────────
const crypto = require('crypto');
const F = require('../services/fresh-start');

async function orgDocsOf(name, orgId) {
    return (await rawCollection(name).where('orgId', '==', orgId).get()).docs;
}

async function freshStartState(orgId) {
    const [org, runs, ...money] = await Promise.all([
        orgRef(orgId).get(),
        orgDocsOf('payroll_runs', orgId),
        ...F.MONEY_COLLECTIONS.map(c => rawCollection(c).where('orgId', '==', orgId).limit(1).get())
    ]);
    const moneyCounts = Object.fromEntries(F.MONEY_COLLECTIONS.map((c, i) => [c, money[i].size]));
    const orgData = org.exists ? org.data() : {};
    return {
        org: orgData,
        orgName: orgData.Display_Name || orgData.displayName || orgData.Legal_Name || orgData.legalName || orgData.name || '',
        reason: F.refusal({ moneyCounts, payrollRuns: runs.map(d => d.data()) })
    };
}

// What would be removed: records per collection (users left out of the count when they stay)
async function freshStartTargets(orgId, actingUserId) {
    const out = {};
    const keptEmployeeIds = new Set();
    for (const name of F.CLEAR_COLLECTIONS) {
        let docs = await orgDocsOf(name, orgId);
        if (name === 'users') {
            docs.filter(d => F.keepsUser({ id: d.id, ...d.data() }, actingUserId))
                .forEach(d => { keptEmployeeIds.add(d.id); if (d.data().employeeId) keptEmployeeIds.add(d.data().employeeId); });
            docs = docs.filter(d => !F.keepsUser({ id: d.id, ...d.data() }, actingUserId));
        }
        if (name === 'employees') docs = docs.filter(d => !keptEmployeeIds.has(d.id) && !keptEmployeeIds.has(d.data().employeeId));
        if (docs.length) out[name] = docs;
    }
    for (const sub of F.CLEAR_SUBCOLLECTIONS) {
        const docs = (await orgRef(orgId).collection(sub).get()).docs.filter(d => !keptEmployeeIds.has(d.id));
        if (docs.length) out[`organizations/${sub}`] = docs;
    }
    return out;
}

const countsOf = (targets) => Object.fromEntries(Object.entries(targets).map(([k, docs]) => [k, docs.length]));

// GET /api/org-setup/start-fresh - whether it is allowed and what it would remove
router.get('/start-fresh', ownerOnly, async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const state = await freshStartState(orgId);
        const counts = state.reason ? {} : countsOf(await freshStartTargets(orgId, req.user.id));
        res.json({ success: true, allowed: !state.reason, reason: state.reason, orgName: state.orgName, counts });
    } catch (err) { send(res, err, 'start-fresh status'); }
});

// GET /api/org-setup/start-fresh/backup - everything that would be removed, as one JSON file.
// Required first: its backupToken (valid 30 minutes) must be sent with the request to clear.
router.get('/start-fresh/backup', ownerOnly, async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const state = await freshStartState(orgId);
        if (state.reason) return res.status(409).json({ success: false, error: state.reason });
        const targets = await freshStartTargets(orgId, req.user.id);
        const backupToken = crypto.randomBytes(16).toString('hex');
        const backupAt = new Date().toISOString();
        await confirmedWrite(() => orgRef(orgId).set({ freshStart: { backupToken, backupAt, backupBy: req.user.email || req.user.id || '' } }, { merge: true }));
        await recordAudit(req, 'ORGANIZATION_BACKUP_DOWNLOADED', { counts: countsOf(targets) });
        res.json({
            success: true,
            backupToken,
            organization: orgId,
            exportedAt: backupAt,
            records: Object.fromEntries(Object.entries(targets).map(([k, docs]) => [k, docs.map(d => ({ id: d.id, ...d.data() }))]))
        });
    } catch (err) { send(res, err, 'start-fresh backup'); }
});

// POST /api/org-setup/start-fresh - { confirmName, backupToken }
router.post('/start-fresh', ownerOnly, async (req, res) => {
    try {
        const orgId = req.user.orgId;
        const b = req.body || {};
        const state = await freshStartState(orgId);
        if (state.reason) return res.status(409).json({ success: false, error: state.reason });
        if (!F.nameMatches(b.confirmName, state.org)) {
            return res.status(400).json({ success: false, error: `Type your organization's name exactly: ${state.orgName}` });
        }
        if (!F.backupStillValid(state.org.freshStart, b.backupToken)) {
            return res.status(400).json({ success: false, error: 'Download the backup first (it is valid for 30 minutes), then try again.' });
        }
        const targets = await freshStartTargets(orgId, req.user.id);
        const refs = Object.values(targets).flat().map(d => d.ref);
        for (let i = 0; i < refs.length; i += 400) {
            const batch = db.batch();
            refs.slice(i, i + 400).forEach(r => batch.delete(r));
            await batch.commit();
        }
        await orgRef(orgId).collection('counters').doc('employee_codes').delete();
        // update() replaces the whole field, so the used backup token is gone
        await orgRef(orgId).update({ freshStart: { startedFreshAt: new Date().toISOString(), startedFreshBy: req.user.email || req.user.id || '' } });
        const removed = countsOf(targets);
        await recordAudit(req, 'ORGANIZATION_STARTED_FRESH', { removed });
        res.json({ success: true, removed, total: refs.length });
    } catch (err) { send(res, err, 'start fresh'); }
});

module.exports = router;
module.exports.allocateCode = allocateCode;
module.exports.isOwner = isOwner;
module.exports.readFormat = readFormat;
