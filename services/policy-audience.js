/**
 * Who a policy is for.
 *
 *   Global         everyone in the organization
 *   Departmental   people in the chosen departments
 *   Specific Role  people with one of the chosen roles: an access role (Employees, Managers, HR,
 *                  Admins, stored as "role:<key>") or a job title (their designation)
 */

const SCOPES = ['Global', 'Departmental', 'Specific Role'];

const ACCESS_ROLES = [
    { value: 'role:employee', label: 'All employees' },
    { value: 'role:manager', label: 'All managers' },
    { value: 'role:hr', label: 'HR team' },
    { value: 'role:admin', label: 'Admins' }
];

const norm = (v) => String(v || '').toLowerCase().replace(/[\s_-]+/g, '');

function accessRole(role) {
    const r = norm(role);
    if (['superadmin', 'admin'].includes(r)) return 'admin';
    if (['hrms', 'hradmin', 'hrpayroll', 'hr'].includes(r)) return 'hr';
    if (r.includes('manager')) return 'manager';
    return 'employee';
}

/**
 * Checks the scope chosen in the Deployment Wizard against the organization's real
 * departments and roles. Returns { scope, targetDepartments, targetRoles } or { error }.
 */
function normalizeAudience(body = {}, { departments = [], jobTitles = [] } = {}) {
    const scope = SCOPES.includes(body.scope) ? body.scope : 'Global';
    if (scope === 'Departmental') {
        const wanted = Array.isArray(body.targetDepartments) ? body.targetDepartments.map(String) : [];
        const chosen = departments.filter(d => wanted.includes(String(d.id)));
        if (!chosen.length) return { error: 'Choose at least one department.' };
        return { scope, targetDepartments: chosen.map(d => ({ id: String(d.id), name: d.name })), targetRoles: [] };
    }
    if (scope === 'Specific Role') {
        const wanted = Array.isArray(body.targetRoles) ? body.targetRoles.map(String) : [];
        const allowed = new Set([...ACCESS_ROLES.map(r => r.value), ...jobTitles]);
        const chosen = [...new Set(wanted.filter(r => allowed.has(r)))];
        if (!chosen.length) return { error: 'Choose at least one role.' };
        return { scope, targetDepartments: [], targetRoles: chosen };
    }
    return { scope: 'Global', targetDepartments: [], targetRoles: [] };
}

/** Whether a policy is meant for this person. Policies saved before targeting existed apply to everyone. */
function appliesTo(policy, person = {}) {
    const scope = policy.scope || 'Global';
    if (scope === 'Departmental') {
        const targets = Array.isArray(policy.targetDepartments) ? policy.targetDepartments : [];
        if (!targets.length) return true;
        return targets.some(t => String(t.id) === String(person.departmentId || '')
            || (t.name && norm(t.name) === norm(person.department || person.departmentName)));
    }
    if (scope === 'Specific Role') {
        const targets = Array.isArray(policy.targetRoles) ? policy.targetRoles : [];
        if (!targets.length) return true;
        const mine = `role:${accessRole(person.role)}`;
        return targets.some(t => t === mine || (person.designation && norm(t) === norm(person.designation)));
    }
    return true;
}

/** A short line for the policy list, e.g. "Engineering, Finance" or "All managers, Accountant". */
function audienceLabel(policy) {
    if (policy.scope === 'Departmental' && (policy.targetDepartments || []).length) {
        return policy.targetDepartments.map(d => d.name).join(', ');
    }
    if (policy.scope === 'Specific Role' && (policy.targetRoles || []).length) {
        return policy.targetRoles.map(r => (ACCESS_ROLES.find(a => a.value === r) || {}).label || r).join(', ');
    }
    return 'Everyone';
}

const isActivePerson = (u) => !/inactive|relieved|exited/i.test(String(u.status || u.employmentStatus || '')) && u.isActive !== false;

module.exports = { SCOPES, ACCESS_ROLES, accessRole, normalizeAudience, appliesTo, audienceLabel, isActivePerson };
