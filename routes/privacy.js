const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { rawCollection } = require('../config/firebase');
const { orgDocs } = require('../config/tenant');
const { verifyToken, authorize, ADMIN_HR_ROLES, requireOrg, isReadOnlyRole, seesFullIdentifiers } = require('../middleware/authMiddleware');
const { recordAudit } = require('../services/audit-log');
const P = require('../services/privacy');

router.use(verifyToken);
router.use(requireOrg);

/**
 * Privacy (DPDP Act 2023) for one organization:
 *   settings   - grievance officer contact and the retention period
 *   my-data    - an employee downloads what the organization holds about them (right of access)
 *   requests   - access / correction / erasure / consent / nomination / grievance requests
 *   retention  - exited employees due for erasure, and the erasure itself
 *   incidents  - personal-data breach register with the 72-hour Board report clock
 *   export-log - pages record every download of full personal data before it happens
 * Requests and incidents are server-only collections: the Firestore rules deny clients.
 */
const ADMIN_HR = authorize(ADMIN_HR_ROLES);
const orgOf = (req) => req.user.orgId;
const now = () => new Date().toISOString();
const fail = (res, err, what) => {
    logger.error(`[privacy] ${what}: ${err.message}`);
    res.status(500).json({ success: false, error: `Could not ${what}` });
};

async function settingsOf(orgId) {
    const snap = await rawCollection('organizations').doc(orgId).get();
    const p = (snap.exists && snap.data().privacy) || {};
    return {
        grievanceOfficerName: p.grievanceOfficerName || '',
        grievanceOfficerEmail: p.grievanceOfficerEmail || '',
        grievanceOfficerPhone: p.grievanceOfficerPhone || '',
        retentionDays: Number(p.retentionDays) > 0 ? Number(p.retentionDays) : P.DEFAULT_RETENTION_DAYS
    };
}

// The caller's own profile ids: the auth uid, and any profile linked to it or carrying their email
async function ownProfiles(req) {
    const { id: uid, orgId, email } = req.user;
    const found = new Map();
    const self = await rawCollection('users').doc(uid).get();
    if (self.exists && self.data().orgId === orgId) found.set(self.id, self.data());
    const linked = await rawCollection('users').where('linkedAuthUid', '==', uid).limit(5).get();
    linked.docs.forEach(d => { if (d.data().orgId === orgId) found.set(d.id, d.data()); });
    if (email) {
        const byEmail = await rawCollection('users').where('email', '==', email).limit(5).get();
        byEmail.docs.forEach(d => { if (d.data().orgId === orgId) found.set(d.id, d.data()); });
    }
    return [...found.entries()].map(([id, data]) => ({ id, ...data }));
}

// ── Settings ────────────────────────────────────────────────────────────────
router.get('/settings', async (req, res) => {
    try { res.json({ success: true, settings: await settingsOf(orgOf(req)), requestTypes: P.REQUEST_TYPES, responseDays: P.RESPONSE_DAYS, keepNote: P.KEEP_NOTE }); }
    catch (e) { fail(res, e, 'load the privacy settings'); }
});

router.put('/settings', ADMIN_HR, async (req, res) => {
    try {
        const b = req.body || {};
        const days = Number(b.retentionDays);
        if (b.retentionDays !== undefined && !(Number.isInteger(days) && days >= 30 && days <= 3650)) {
            return res.status(400).json({ success: false, error: 'Retention must be a whole number of days between 30 and 3650.' });
        }
        const privacy = {
            grievanceOfficerName: String(b.grievanceOfficerName || '').trim().slice(0, 120),
            grievanceOfficerEmail: String(b.grievanceOfficerEmail || '').trim().slice(0, 200),
            grievanceOfficerPhone: String(b.grievanceOfficerPhone || '').trim().slice(0, 40),
            retentionDays: Number.isInteger(days) ? days : P.DEFAULT_RETENTION_DAYS,
            updatedAt: now(), updatedBy: req.user.id
        };
        await rawCollection('organizations').doc(orgOf(req)).set({ privacy }, { merge: true });
        await recordAudit(req, 'PRIVACY_SETTINGS_UPDATED', { retentionDays: privacy.retentionDays });
        res.json({ success: true, settings: await settingsOf(orgOf(req)) });
    } catch (e) { fail(res, e, 'save the privacy settings'); }
});

// ── Right of access: everything held about the caller ───────────────────────
router.get('/my-data', async (req, res) => {
    try {
        const orgId = orgOf(req);
        const profiles = await ownProfiles(req);
        const ids = [...new Set([req.user.id, ...profiles.map(p => p.id), ...profiles.map(p => p.employeeId).filter(Boolean)])];
        const orgRef = rawCollection('organizations').doc(orgId);
        const byIds = async (name, field) => {
            const out = [];
            for (const id of ids) {
                const snap = await rawCollection(name).where(field, '==', id).limit(500).get();
                snap.docs.forEach(d => { if (d.data().orgId === orgId) out.push({ id: d.id, ...d.data() }); });
            }
            return out;
        };
        const docById = async (ref) => { const s = await ref.get(); return s.exists ? { id: s.id, ...s.data() } : null; };
        const [employees, finance, payroll, salary, leave, attendance, exits, requests] = await Promise.all([
            Promise.all(ids.map(id => docById(rawCollection('employees').doc(id)))),
            Promise.all(ids.map(id => docById(orgRef.collection('employee_finance').doc(id)))),
            Promise.all(ids.map(id => docById(rawCollection('payroll_profiles').doc(id)))),
            Promise.all(ids.map(id => orgRef.collection('salary_structures').where('employeeId', '==', id).get()
                .then(s => s.docs.map(d => ({ id: d.id, ...d.data() }))))),
            byIds('leave_requests', 'employeeId'),
            byIds('attendance', 'employeeId'),
            byIds('employee_exits', 'employeeId'),
            byIds('privacy_requests', 'requesterId')
        ]);
        const settings = await settingsOf(orgId);
        await recordAudit(req, 'PERSONAL_DATA_ACCESS_EXPORT', { subjectId: req.user.id });
        res.set('Cache-Control', 'no-store');
        res.json({
            success: true,
            generatedAt: now(),
            organization: orgId,
            grievanceOfficer: { name: settings.grievanceOfficerName, email: settings.grievanceOfficerEmail, phone: settings.grievanceOfficerPhone },
            purposes: 'Employment: payroll, statutory filings (PF, ESIC, PT, TDS), attendance and leave, performance and HR administration.',
            sharedWith: 'Payroll bank and payout provider (salary transfer), EPFO / ESIC / tax authorities (statutory filings), the hosting and email providers that run this system.',
            data: {
                profile: profiles,
                employeeRecord: employees.filter(Boolean),
                bankAndStatutory: finance.filter(Boolean),
                payrollProfile: payroll.filter(Boolean),
                salaryStructures: salary.flat(),
                leaveRequests: leave,
                attendance,
                exit: exits,
                privacyRequests: requests
            }
        });
    } catch (e) { fail(res, e, 'collect your data'); }
});

// ── Data-principal requests ─────────────────────────────────────────────────
router.post('/requests', async (req, res) => {
    try {
        if (isReadOnlyRole(req.user.role)) return res.status(403).json({ success: false, error: 'Your access is view-only.' });
        const v = P.validateRequest(req.body);
        if (v.error) return res.status(400).json({ success: false, error: v.error });
        const createdAt = now();
        const doc = {
            orgId: orgOf(req), type: v.type, details: v.details, status: 'Open',
            requesterId: req.user.id, requesterName: req.user.name || req.user.email || '', requesterEmail: req.user.email || '',
            createdAt, dueBy: P.requestDueDate(createdAt), history: [{ at: createdAt, by: req.user.id, status: 'Open' }]
        };
        const ref = await rawCollection('privacy_requests').add(doc);
        await rawCollection('notifications').add({
            orgId: doc.orgId, target: 'hrms', type: 'privacy_request', title: 'New privacy request',
            message: `${doc.requesterName || 'An employee'} raised a ${v.type.replace('_', ' ')} request. Answer by ${doc.dueBy.slice(0, 10)}.`,
            priority: 'high', timestamp: new Date(), readBy: [], clearedBy: []
        });
        await recordAudit(req, 'PRIVACY_REQUEST_RAISED', { requestId: ref.id, requestType: v.type });
        res.status(201).json({ success: true, request: { id: ref.id, ...doc } });
    } catch (e) { fail(res, e, 'raise the request'); }
});

// Employees see their own; admin/HR (and auditors) see the organization's
router.get('/requests', async (req, res) => {
    try {
        const all = await orgDocs(rawCollection, 'privacy_requests', orgOf(req), 2000);
        const staff = ADMIN_HR_ROLES.some(r => r.toLowerCase() === String(req.user.role).toLowerCase()) || isReadOnlyRole(req.user.role);
        const mine = all.filter(r => staff || r.requesterId === req.user.id);
        mine.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        const today = now();
        res.json({ success: true, requests: mine.map(r => ({ ...r, overdue: !['Completed', 'Rejected'].includes(r.status) && r.dueBy < today })) });
    } catch (e) { fail(res, e, 'load the requests'); }
});

router.patch('/requests/:id', ADMIN_HR, async (req, res) => {
    try {
        const ref = rawCollection('privacy_requests').doc(req.params.id);
        const snap = await ref.get();
        if (!snap.exists || snap.data().orgId !== orgOf(req)) return res.status(404).json({ success: false, error: 'Request not found' });
        const status = String((req.body || {}).status || '');
        const response = String((req.body || {}).response || '').trim().slice(0, 4000);
        if (!P.REQUEST_STATUSES.includes(status)) return res.status(400).json({ success: false, error: `status must be one of ${P.REQUEST_STATUSES.join(', ')}` });
        if (['Completed', 'Rejected'].includes(status) && response.length < 5) {
            return res.status(400).json({ success: false, error: 'Write the answer the employee will see (at least 5 characters).' });
        }
        const r = snap.data();
        const at = now();
        await ref.update({ status, response, respondedBy: req.user.id, respondedAt: at, history: [...(r.history || []), { at, by: req.user.id, status }] });
        await rawCollection('notifications').add({
            orgId: r.orgId, target: r.requesterId, targetUid: r.requesterId, title: `Your privacy request is ${status.toLowerCase()}`,
            message: response || `Status: ${status}`, priority: 'normal', timestamp: new Date(), readBy: [], clearedBy: []
        });
        await recordAudit(req, 'PRIVACY_REQUEST_UPDATED', { requestId: ref.id, status });
        res.json({ success: true });
    } catch (e) { fail(res, e, 'update the request'); }
});

// ── Retention and erasure after exit ────────────────────────────────────────
router.get('/retention', ADMIN_HR, async (req, res) => {
    try {
        const orgId = orgOf(req);
        const [users, exits, settings] = await Promise.all([
            orgDocs(rawCollection, 'users', orgId, 5000),
            orgDocs(rawCollection, 'employee_exits', orgId, 5000),
            settingsOf(orgId)
        ]);
        res.json({ success: true, retentionDays: settings.retentionDays, keepNote: P.KEEP_NOTE, people: P.retentionQueue(users, exits, { retentionDays: settings.retentionDays }) });
    } catch (e) { fail(res, e, 'load the retention list'); }
});

router.post('/retention/:userId/erase', ADMIN_HR, async (req, res) => {
    try {
        const orgId = orgOf(req);
        const userRef = rawCollection('users').doc(req.params.userId);
        const snap = await userRef.get();
        if (!snap.exists || snap.data().orgId !== orgId) return res.status(404).json({ success: false, error: 'Employee not found' });
        const user = { id: snap.id, ...snap.data() };
        const [exits, settings] = await Promise.all([orgDocs(rawCollection, 'employee_exits', orgId, 5000), settingsOf(orgId)]);
        const row = P.retentionQueue([user], exits, { retentionDays: settings.retentionDays })[0];
        const force = (req.body || {}).reason && String(req.body.reason).trim().length >= 5; // e.g. an erasure request answered early
        if (!row) return res.status(409).json({ success: false, error: 'Only exited employees who are not yet erased can be erased.' });
        if (!row.due && !force) return res.status(409).json({ success: false, error: `Not due until ${row.dueOn || 'an exit date is recorded'}. Give a reason (such as the employee's erasure request) to erase earlier.` });

        const at = now();
        await userRef.update(P.erasureUpdate(user, { by: req.user.id, at }));
        const emp = await rawCollection('employees').doc(user.id).get();
        if (emp.exists && emp.data().orgId === orgId) await emp.ref.update(P.erasureUpdate(emp.data(), { by: req.user.id, at }));
        const fin = rawCollection('organizations').doc(orgId).collection('employee_finance').doc(user.employeeId || user.id);
        if ((await fin.get()).exists) await fin.set({ banking: null, anonymisedAt: at }, { merge: true });
        await recordAudit(req, 'PERSONAL_DATA_ERASED', { subjectId: user.id, early: !row.due, reason: force ? String(req.body.reason).trim().slice(0, 500) : null });
        res.json({ success: true, erasedAt: at, kept: P.KEEP_NOTE });
    } catch (e) { fail(res, e, 'erase the personal data'); }
});

// ── Breach register ─────────────────────────────────────────────────────────
const withState = (inc) => ({ ...inc, ...P.incidentState(inc) });

router.get('/incidents', ADMIN_HR, async (req, res) => {
    try {
        const list = (await orgDocs(rawCollection, 'privacy_incidents', orgOf(req), 1000)).map(withState);
        list.sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)));
        res.json({ success: true, reportHours: P.REPORT_HOURS, incidents: list });
    } catch (e) { fail(res, e, 'load the incidents'); }
});

router.post('/incidents', ADMIN_HR, async (req, res) => {
    try {
        const v = P.validateIncident(req.body);
        if (v.error) return res.status(400).json({ success: false, error: v.error });
        const doc = { orgId: orgOf(req), ...v, status: 'Open', reportedBy: req.user.id, createdAt: now(), log: [{ at: now(), by: req.user.id, note: 'Recorded' }] };
        const ref = await rawCollection('privacy_incidents').add(doc);
        await recordAudit(req, 'BREACH_RECORDED', { incidentId: ref.id });
        res.status(201).json({ success: true, incident: withState({ id: ref.id, ...doc }) });
    } catch (e) { fail(res, e, 'record the incident'); }
});

// Mark a step done (boardIntimated / detailedReport / status), or notify the affected people
router.patch('/incidents/:id', ADMIN_HR, async (req, res) => {
    try {
        const ref = rawCollection('privacy_incidents').doc(req.params.id);
        const snap = await ref.get();
        if (!snap.exists || snap.data().orgId !== orgOf(req)) return res.status(404).json({ success: false, error: 'Incident not found' });
        const inc = snap.data();
        const b = req.body || {};
        const at = now();
        const update = {};
        const notes = [];
        if (b.boardIntimated && !inc.boardIntimatedAt) { update.boardIntimatedAt = at; notes.push('Board intimated'); }
        if (b.detailedReport && !inc.detailedReportAt) { update.detailedReportAt = at; notes.push('Detailed report sent to the Board'); }
        if (b.status) {
            if (!P.INCIDENT_STATUSES.includes(b.status)) return res.status(400).json({ success: false, error: `status must be one of ${P.INCIDENT_STATUSES.join(', ')}` });
            update.status = b.status; notes.push(`Status: ${b.status}`);
        }
        for (const k of ['description', 'dataCategories', 'likelyImpact', 'mitigation']) if (typeof b[k] === 'string') update[k] = b[k].trim();
        if (b.notify) {
            const message = String(b.notify.message || '').trim();
            if (message.length < 20) return res.status(400).json({ success: false, error: 'The notice must say what happened, the likely effect, what was done and whom to contact (at least 20 characters).' });
            const ids = Array.isArray(b.notify.userIds) ? b.notify.userIds.map(String).slice(0, 5000) : [];
            if (!ids.length && !b.notify.everyone) return res.status(400).json({ success: false, error: 'Choose the affected people, or everyone.' });
            const title = 'Important: a personal data incident';
            const targets = b.notify.everyone ? ['all'] : ids;
            for (const t of targets) {
                await rawCollection('notifications').add({ orgId: inc.orgId, target: t, ...(t === 'all' ? {} : { targetUid: t }), title, message, priority: 'high', timestamp: new Date(), readBy: [], clearedBy: [] });
            }
            update.peopleNotifiedAt = inc.peopleNotifiedAt || at;
            update.peopleNotifiedCount = b.notify.everyone ? 'everyone' : (Number(inc.peopleNotifiedCount) || 0) + ids.length;
            notes.push(b.notify.everyone ? 'Everyone in the organization notified' : `${ids.length} people notified`);
        }
        if (!notes.length && !Object.keys(update).length) return res.status(400).json({ success: false, error: 'Nothing to update' });
        update.log = [...(inc.log || []), ...notes.map(note => ({ at, by: req.user.id, note }))];
        await ref.update(update);
        await recordAudit(req, 'BREACH_UPDATED', { incidentId: ref.id, steps: notes });
        res.json({ success: true, incident: withState({ id: ref.id, ...inc, ...update }) });
    } catch (e) { fail(res, e, 'update the incident'); }
});

// ── Download log: a page calls this before it hands over a file of personal data ──
// Files built in the browser with full account numbers: only admin and HR may take them out.
// The page stops the download when this refuses, so a manager or auditor who can open the page
// still gets no file. (The Master Report CSV is masked by the server for them, so it is allowed.)
const FULL_DATA_EXPORTS = ['Bank transfer file', 'Bank disbursement file', 'Payout register', 'Statutory filing pack CSV'];

router.post('/export-log', async (req, res) => {
    try {
        const b = req.body || {};
        const what = String(b.what || '').trim().slice(0, 100);
        if (!what) return res.status(400).json({ success: false, error: 'what is required' });
        if (FULL_DATA_EXPORTS.includes(what) && !seesFullIdentifiers(req.user)) {
            await recordAudit(req, 'PERSONAL_DATA_EXPORT_REFUSED', { what });
            return res.status(403).json({ success: false, error: 'only admin and HR can download full bank details' });
        }
        await recordAudit(req, 'PERSONAL_DATA_EXPORT', {
            what,
            filter: String(b.filter || '').slice(0, 200),
            columns: Array.isArray(b.columns) ? b.columns.map(String).slice(0, 100) : [],
            rowCount: Number.isFinite(Number(b.rowCount)) ? Number(b.rowCount) : null
        });
        res.json({ success: true });
    } catch (e) { fail(res, e, 'record the download'); }
});

module.exports = router;
