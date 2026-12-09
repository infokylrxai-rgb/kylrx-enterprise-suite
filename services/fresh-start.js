/**
 * "Start fresh": a Super Admin clears test and demo data from their own organization before
 * going live. Only that organization's records (tagged with its orgId) are touched.
 *
 * Cleared: people (except Admin / Super Admin accounts), their attendance, leave, tasks, pay
 * records, policies, messages and similar activity.
 * Kept: the organization record, departments, command centres, shifts, holidays, leave types,
 * business units and other setup; the audit log; recorded data breaches (a legal record).
 *
 * Refused once real money has moved (a bank transfer, a disbursement, or a payroll run that was
 * approved or paid): from then on those records must be kept.
 */

const CLEAR_COLLECTIONS = [
    // people
    'users', 'employees', 'bank_details', 'bank_verifications', 'employee_assignments', 'employee_exits',
    'exits', 'onboarding_invites', 'manager_change_requests', 'inactivity_logs', 'conversion_audit',
    // time and work
    'attendance', 'attendance_records', 'attendance_regularizations', 'leave_requests', 'leaves',
    'employee_eods', 'tasks', 'pms_tasks', 'pms_reviews', 'pms_documents', 'performance_snapshots',
    'performance_metrics', 'feedbacks',
    // pay (only while nothing has been paid; see guard)
    'payroll_runs', 'payroll_profiles', 'payroll_documents', 'payment_batches', 'payroll_disbursement_batches',
    'disbursement_batches', 'validation_issues', 'payroll_validation_issues', 'payroll_exception_alerts',
    'payroll_reprocessing_queue', 'gratuity_settlements',
    // messages and notices
    'notifications', 'messages', 'conversations', 'broadcasts', 'activities',
    // policies
    'policies', 'policy_audit', 'policy_versions', 'policy_acknowledgments', 'compliance_plans',
    // assets
    'assets', 'asset_audit_logs', 'asset_declarations', 'asset_issue_reports',
    // privacy requests (incidents are kept)
    'privacy_requests'
];

// Under organizations/{orgId}/...
const CLEAR_SUBCOLLECTIONS = [
    'employee_identity', 'employee_finance', 'salary_structures',
    'employee_pt_details', 'employee_esic_details', 'employee_pf_details'
];

// Any of these for the organization means real money moved
const MONEY_COLLECTIONS = ['bank_transfers', 'disbursement_logs', 'cashfree_transfer_index'];
const PAID_RUN_STATUS = /approved|final|lock|paid|disburs|complete/i;

const normalizeRole = (role) => String(role || '').toLowerCase().replace(/[\s_-]+/g, '');

/** Accounts that stay: Admin and Super Admin accounts, and the person doing it. */
function keepsUser(user, actingUserId) {
    if (!user) return false;
    if (user.id === actingUserId || user.uid === actingUserId || user.linkedAuthUid === actingUserId) return true;
    return ['superadmin', 'admin'].includes(normalizeRole(user.role));
}

/** Why start fresh is not allowed, or null. counts: { bank_transfers: n, ... }, runs: payroll_runs docs. */
function refusal({ moneyCounts = {}, payrollRuns = [] } = {}) {
    const moved = MONEY_COLLECTIONS.filter(c => (moneyCounts[c] || 0) > 0);
    if (moved.length) return 'Real payments have been made from this organization, so its records must be kept.';
    if (payrollRuns.some(r => PAID_RUN_STATUS.test(String(r.status || '')))) {
        return 'A payroll run has been approved or paid, so its records must be kept.';
    }
    return null;
}

/** The typed confirmation must be the organization's name (case and extra spaces ignored). */
function nameMatches(typed, org = {}) {
    const clean = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const t = clean(typed);
    if (!t) return false;
    return [org.Display_Name, org.displayName, org.Legal_Name, org.legalName, org.name].some(n => n && clean(n) === t);
}

const BACKUP_VALID_MS = 30 * 60 * 1000;

function backupStillValid(fresh, token, now = Date.now()) {
    if (!fresh || !token || fresh.backupToken !== token) return false;
    const at = Date.parse(fresh.backupAt);
    return Number.isFinite(at) && now - at <= BACKUP_VALID_MS;
}

module.exports = { CLEAR_COLLECTIONS, CLEAR_SUBCOLLECTIONS, MONEY_COLLECTIONS, keepsUser, refusal, nameMatches, backupStillValid, BACKUP_VALID_MS };
