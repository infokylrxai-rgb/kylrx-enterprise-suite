/**
 * Company setup: the employee code format and the organization's departments.
 * Everything goes through /api/org-setup, which checks the role and the organization.
 */
// Loaded first: it adds the signed-in user's token to /api calls
import './firebase-config.js';

const API = `${window.API_BASE || window.location.origin}/api/org-setup`;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, options = {}) {
    const res = await fetch(API + path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) throw new Error(body.error || body.message || `HTTP ${res.status}`);
    return body;
}
function note(id, text, bad) { const el = $(id); el.textContent = text; el.classList.toggle('bad', !!bad); }

// Same rule as services/employee-code.js formatCode, for the live example only
function exampleCode(f) {
    const parts = [f.companyCode || 'ABC'];
    if (f.includeType) parts.push('FTE');
    if (f.includeDepartment) parts.push('ENG');
    if (f.includeYear) parts.push(String(new Date().getFullYear()));
    parts.push(String(f.startAt || 1).padStart(f.digits || 4, '0'));
    return parts.join('-');
}

function readForm() {
    return {
        companyCode: $('fCompany').value.trim().toUpperCase(),
        digits: Number($('fDigits').value),
        startAt: Number($('fStart').value),
        includeType: $('fType').checked,
        includeDepartment: $('fDept').checked,
        includeYear: $('fYear').checked
    };
}
const showExample = () => { $('fExample').textContent = exampleCode(readForm()); };

function setSteps(hasFormat, deptCount) {
    $('stepFormat').classList.toggle('done', hasFormat);
    $('stepDepts').classList.toggle('done', deptCount > 0);
}

let state = { codeFormat: null, departments: [] };

function renderDepartments() {
    const body = $('deptBody');
    if (!state.departments.length) {
        body.innerHTML = '<tr><td colspan="3" class="pv-empty">No departments yet. Add your first one below.</td></tr>';
        return;
    }
    body.innerHTML = state.departments.map(d => `
        <tr>
            <td>${esc(d.name)}</td>
            <td><strong>${esc(d.code)}</strong></td>
            <td style="text-align:right">${d.removable
                ? `<button type="button" class="btn btn-outline pv-small" data-del="${esc(d.id)}" data-name="${esc(d.name)}">Remove</button>`
                : '<span class="pv-note">From Smart Onboarding import</span>'}</td>
        </tr>`).join('');
}

async function load() {
    try {
        const data = await api('');
        state = data;
        const f = data.codeFormat;
        if (f) {
            $('fCompany').value = f.companyCode;
            $('fDigits').value = String(f.digits);
            $('fStart').value = f.startAt;
            $('fType').checked = !!f.includeType;
            $('fDept').checked = !!f.includeDepartment;
            $('fYear').checked = !!f.includeYear;
            note('formatNote', 'Saved. Changes apply to new codes only; existing employees keep theirs.');
        } else {
            note('formatNote', 'Not set yet. Until it is saved, no employee codes are created.', true);
        }
        if (!data.canEditFormat) {
            [...$('formatForm').elements].forEach(el => { el.disabled = true; });
            note('formatMsg', 'Only the Super Admin can change the format.');
        }
        showExample();
        renderDepartments();
        setSteps(!!f, data.departments.length);
    } catch (e) {
        note('formatNote', `Could not load the setup: ${e.message}`, true);
        $('deptBody').innerHTML = `<tr><td colspan="3" class="pv-empty bad">${esc(e.message)}</td></tr>`;
    }
}

$('formatForm').addEventListener('input', showExample);
$('formatForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('formatSave');
    btn.disabled = true;
    try {
        const { example } = await api('/code-format', { method: 'PUT', body: JSON.stringify(readForm()) });
        note('formatMsg', `Saved. The next code will look like ${example}.`);
        await load();
    } catch (e) {
        note('formatMsg', e.message, true);
    } finally {
        btn.disabled = state.canEditFormat === false;
    }
});

// Suggest a code from the department name until the user types their own
let codeTouched = false;
$('dCode').addEventListener('input', () => { codeTouched = true; });
$('dName').addEventListener('input', () => {
    if (!codeTouched) $('dCode').value = $('dName').value.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
});
$('deptForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
        const { department } = await api('/departments', { method: 'POST', body: JSON.stringify({ name: $('dName').value, code: $('dCode').value }) });
        note('deptMsg', `${department.name} added.`);
        $('dName').value = ''; $('dCode').value = ''; codeTouched = false;
        await load();
    } catch (e) { note('deptMsg', e.message, true); }
});
$('deptBody').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-del]');
    if (!btn) return;
    if (!window.confirm(`Remove the ${btn.dataset.name} department?`)) return;
    try {
        await api(`/departments/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
        note('deptMsg', `${btn.dataset.name} removed.`);
        await load();
    } catch (e) { note('deptMsg', e.message, true); }
});

// ── Start fresh (Super Admin) ───────────────────────────────────────────────
const LABELS = {
    users: 'people', employees: 'employee records', attendance: 'attendance', attendance_records: 'attendance',
    leave_requests: 'leave requests', leaves: 'leave', employee_eods: 'end-of-day reports', tasks: 'tasks',
    payroll_runs: 'payroll runs', payroll_profiles: 'pay profiles', payment_batches: 'payment batches',
    notifications: 'notifications', messages: 'messages', policies: 'policies', assets: 'assets'
};
let freshToken = null;
let freshOrgName = '';

async function loadFresh() {
    let data;
    try { data = await api('/start-fresh'); } catch (e) {
        // 403: not the Super Admin, so the section stays hidden
        if (!/super admin/i.test(e.message)) { $('freshCard').hidden = false; note('freshStatus', e.message, true); }
        return;
    }
    $('freshCard').hidden = false;
    freshOrgName = data.orgName;
    $('freshOrgName').textContent = data.orgName || '(set your organization name in Smart Onboarding first)';
    if (!data.allowed) { note('freshStatus', data.reason, true); $('freshSteps').hidden = true; return; }
    const entries = Object.entries(data.counts || {});
    const total = entries.reduce((s, [, n]) => s + n, 0);
    note('freshStatus', total ? `${total} records would be removed:` : 'There is no test data to remove.');
    $('freshCounts').innerHTML = entries.map(([k, n]) => `<li>${esc(n)} ${esc(LABELS[k] || k.replace('organizations/', '').replace(/_/g, ' '))}</li>`).join('');
    $('freshSteps').hidden = !total;
}

$('freshBackup').addEventListener('click', async () => {
    const btn = $('freshBackup');
    btn.disabled = true;
    try {
        const backup = await api('/start-fresh/backup');
        freshToken = backup.backupToken;
        const { backupToken, ...file } = backup;
        const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `kylrx-backup-${backup.organization}-${backup.exportedAt.slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        note('freshBackupMsg', 'Backup downloaded. Keep the file safe. Step 2 is open for 30 minutes.');
        $('freshName').disabled = false;
        $('freshName').focus();
    } catch (e) {
        note('freshBackupMsg', e.message, true);
    } finally { btn.disabled = false; }
});

$('freshName').addEventListener('input', () => {
    const typed = $('freshName').value.trim().replace(/\s+/g, ' ').toLowerCase();
    $('freshGo').disabled = !freshToken || !freshOrgName || typed !== freshOrgName.trim().replace(/\s+/g, ' ').toLowerCase();
});

$('freshForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!window.confirm('This permanently removes the test data listed above. Continue?')) return;
    const btn = $('freshGo');
    btn.disabled = true;
    note('freshMsg', 'Removing…');
    try {
        const { total } = await api('/start-fresh', { method: 'POST', body: JSON.stringify({ confirmName: $('freshName').value, backupToken: freshToken }) });
        freshToken = null;
        $('freshName').value = ''; $('freshName').disabled = true;
        note('freshMsg', `Done: ${total} records removed. You can now add your real team.`);
        await loadFresh();
    } catch (e) {
        note('freshMsg', e.message, true);
        btn.disabled = false;
    }
});

load();
loadFresh();
