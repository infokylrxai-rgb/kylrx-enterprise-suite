/**
 * DPDP Act 2023 / DPDP Rules 2025 duties, as plain functions the privacy routes use:
 *   - rights of the employee (s.11-14): request types and the 90-day answer deadline
 *   - retention (s.8(7)): which exited employees are due for erasure, and what erasure removes
 *     while keeping the records labour and tax law still require
 *   - breach intimation (s.8(6), Rule 7): the 72-hour detailed report deadline
 *
 * Kept free of Firestore so it can be tested directly.
 */

const DAY = 24 * 60 * 60 * 1000;

// What an employee can ask for. The labels are shown on both portals.
const REQUEST_TYPES = {
    access: 'A summary of my personal data and who it is shared with',
    correction: 'Correct or complete my personal data',
    erasure: 'Erase personal data that is no longer needed',
    withdraw_consent: 'Withdraw consent I gave for an optional use',
    nomination: 'Nominate someone to act for me (death or incapacity)',
    grievance: 'A complaint about how my personal data is handled'
};
const REQUEST_STATUSES = ['Open', 'In progress', 'Completed', 'Rejected'];
const RESPONSE_DAYS = 90; // DPDP Rules 2025: grievances answered within 90 days at most

function requestDueDate(createdAt) {
    return new Date(new Date(createdAt).getTime() + RESPONSE_DAYS * DAY).toISOString();
}

function validateRequest(body = {}) {
    const type = String(body.type || '').trim();
    const details = String(body.details || '').trim();
    if (!REQUEST_TYPES[type]) return { error: `type must be one of: ${Object.keys(REQUEST_TYPES).join(', ')}` };
    if (details.length < 5) return { error: 'Please describe the request (at least 5 characters).' };
    if (details.length > 4000) return { error: 'Please keep the description under 4000 characters.' };
    return { type, details };
}

// ── Retention ────────────────────────────────────────────────────────────────
// After exit, profile data that is not needed for a legal duty is erased. Kept: identity and
// statutory numbers (PF/ESIC/tax returns can be reopened for years), dates of service, and the
// pay records, which live in their own collections and are not touched here.
const DEFAULT_RETENTION_DAYS = 365;

const ERASE_FIELDS = [
    'phone', 'phoneNumber', 'mobile', 'mobileNumber', 'alternatePhone', 'personalEmail',
    'address', 'currentAddress', 'permanentAddress', 'addressLine1', 'addressLine2', 'city', 'state', 'pincode', 'postalCode',
    'emergencyContact', 'emergencyContactName', 'emergencyContactPhone', 'emergencyContacts',
    'photoURL', 'photoUrl', 'avatar', 'profilePhoto',
    'bloodGroup', 'maritalStatus', 'religion', 'nationality', 'spouseName', 'fatherName', 'motherName',
    'familyMembers', 'dependents', 'nominees', 'aadhaarLast4', 'bankDetails', 'bankName', 'accountNumber', 'ifsc',
    'documents', 'skills', 'bio', 'linkedin', 'socialLinks', 'fcmTokens', 'deviceTokens'
];
const KEEP_NOTE = 'Kept for legal duties: name, employee id, PAN, UAN, ESIC number, date of birth, dates of joining and leaving, and pay records.';

function exitDateOf(user = {}, exit = null) {
    return (exit && (exit.lwd || exit.lastWorkingDay || exit.relievedAt))
        || user.relievedAt || user.lastWorkingDay || user.exitDate || null;
}

function isExited(user = {}, exit = null) {
    const s = String(user.employmentStatus || user.status || '').toLowerCase();
    return user.isActive === false || s === 'exited' || s === 'relieved' || s === 'terminated'
        || (exit && /closed|completed|final/i.test(String(exit.status || '')));
}

// One row per exited, not yet erased employee: due once the exit date is older than the retention period
function retentionQueue(users = [], exits = [], { today = new Date(), retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
    const exitBy = {};
    exits.forEach(e => { const k = e.employeeId || e.userId; if (k) exitBy[k] = e; });
    const now = new Date(today).getTime();
    return users
        .filter(u => !u.anonymisedAt && !/^platform|super.?admin/i.test(String(u.role || '')))
        .map(u => {
            const exit = exitBy[u.id] || exitBy[u.employeeId] || null;
            if (!isExited(u, exit)) return null;
            const exitDate = exitDateOf(u, exit);
            const exitMs = exitDate ? new Date(exitDate).getTime() : NaN;
            const dueOn = Number.isFinite(exitMs) ? new Date(exitMs + retentionDays * DAY).toISOString().slice(0, 10) : null;
            return {
                id: u.id, employeeId: u.employeeId || '', name: u.name || u.email || u.id,
                exitDate: exitDate ? String(exitDate).slice(0, 10) : '',
                dueOn: dueOn || '',
                due: Number.isFinite(exitMs) && now >= exitMs + retentionDays * DAY
            };
        })
        .filter(Boolean)
        .sort((a, b) => (b.due - a.due) || String(a.dueOn).localeCompare(String(b.dueOn)));
}

// The update that erases a profile: every ERASE_FIELDS key present becomes null
function erasureUpdate(user = {}, { by, at = new Date().toISOString() } = {}) {
    const update = {};
    for (const k of ERASE_FIELDS) if (k in user) update[k] = null;
    update.anonymisedAt = at;
    update.anonymisedBy = by || null;
    update.isActive = false;
    return update;
}

// ── Breach intimation ────────────────────────────────────────────────────────
// Rule 7: tell the Board and each affected person without delay; a detailed report to the
// Board within 72 hours of becoming aware (or longer, if the Board allows).
const REPORT_HOURS = 72;
const INCIDENT_STATUSES = ['Open', 'Contained', 'Reported', 'Closed'];

function incidentDeadline(detectedAt) {
    return new Date(new Date(detectedAt).getTime() + REPORT_HOURS * 60 * 60 * 1000).toISOString();
}

function incidentState(inc = {}, now = new Date()) {
    const deadline = incidentDeadline(inc.detectedAt);
    const left = new Date(deadline).getTime() - new Date(now).getTime();
    const steps = {
        boardIntimated: !!inc.boardIntimatedAt,
        peopleNotified: !!inc.peopleNotifiedAt,
        detailedReport: !!inc.detailedReportAt
    };
    return {
        deadline,
        hoursLeft: Math.round(left / 36e5),
        overdue: !steps.detailedReport && left < 0,
        steps
    };
}

function validateIncident(body = {}) {
    const title = String(body.title || '').trim();
    const detectedAt = body.detectedAt ? new Date(body.detectedAt) : new Date();
    if (title.length < 3) return { error: 'Give the incident a short title.' };
    if (Number.isNaN(detectedAt.getTime())) return { error: 'detectedAt is not a valid date/time.' };
    const n = Number(body.affectedCount);
    return {
        title,
        detectedAt: detectedAt.toISOString(),
        description: String(body.description || '').trim(),
        dataCategories: String(body.dataCategories || '').trim(),
        affectedCount: Number.isFinite(n) && n >= 0 ? n : null,
        likelyImpact: String(body.likelyImpact || '').trim(),
        mitigation: String(body.mitigation || '').trim()
    };
}

module.exports = {
    REQUEST_TYPES, REQUEST_STATUSES, RESPONSE_DAYS, requestDueDate, validateRequest,
    DEFAULT_RETENTION_DAYS, ERASE_FIELDS, KEEP_NOTE, retentionQueue, erasureUpdate, isExited,
    REPORT_HOURS, INCIDENT_STATUSES, incidentDeadline, incidentState, validateIncident
};
