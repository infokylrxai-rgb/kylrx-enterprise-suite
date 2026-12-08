// Master Report Centre: every employee with master, job and finance details (GET /api/reports/master).
// The API returns all statuses once; the status chips, section toggles and search filter in the page.
import "./firebase-config.js"; // signs /api requests with the user's token

const API = `${window.API_BASE || window.location.origin}/api/reports/master`;

const COLUMNS = {
    master: [
        ['employeeId', 'Employee ID'], ['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'],
        ['gender', 'Gender'], ['dateOfBirth', 'Date of birth'], ['personalEmail', 'Personal email']
    ],
    job: [
        ['designation', 'Designation'], ['department', 'Department'], ['subDepartment', 'Sub-department'],
        ['businessUnit', 'Business unit'], ['employeeType', 'Employee type'], ['location', 'Location'],
        ['manager', 'Manager'], ['dateOfJoining', 'Date of joining'], ['resignationDate', 'Resigned on'],
        ['lastWorkingDay', 'Last working day']
    ],
    finance: [
        ['bankName', 'Bank'], ['account', 'Account'], ['ifsc', 'IFSC'], ['bankStatus', 'Bank verification'],
        ['pan', 'PAN'], ['aadhaar', 'Aadhaar'], ['uan', 'UAN'], ['esic', 'ESIC'], ['salaryStructure', 'Salary structure'], ['annualCtc', 'Annual CTC']
    ]
};
const GROUP_LABEL = { master: 'Master details', job: 'Job details', finance: 'Finance details' };

const state = { rows: [], counts: {}, status: 'All', sections: new Set(['master', 'job', 'finance']), search: '' };
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => (typeof n === 'number' ? '₹' + n.toLocaleString('en-IN') : n);
const cell = (group, key, row) => {
    const v = row[group] ? row[group][key] : '';
    return group === 'finance' && key === 'annualCtc' ? inr(v) : v;
};

function visibleRows() {
    const q = state.search.trim().toLowerCase();
    return state.rows.filter(r => (state.status === 'All' || r.status === state.status) &&
        (!q || [r.master.employeeId, r.master.name, r.master.email, r.job.department, r.job.designation, r.job.businessUnit]
            .some(v => String(v || '').toLowerCase().includes(q))));
}

function render() {
    const groups = ['master', 'job', 'finance'].filter(g => state.sections.has(g));
    $('mrHead').innerHTML =
        `<tr><th rowspan="2">Status</th>${groups.map(g => `<th colspan="${COLUMNS[g].length}" class="grp-${g}">${GROUP_LABEL[g]}</th>`).join('')}</tr>` +
        `<tr>${groups.map(g => COLUMNS[g].map(([, label]) => `<th>${label}</th>`).join('')).join('')}</tr>`;
    const rows = visibleRows();
    const span = 1 + groups.reduce((n, g) => n + COLUMNS[g].length, 0);
    $('mrBody').innerHTML = rows.length
        ? rows.map(r => `<tr><td><span class="mr-badge ${esc(r.status)}">${esc(r.status)}</span></td>${groups.map(g => COLUMNS[g].map(([k]) => `<td>${esc(cell(g, k, r)) || '<span style="color:var(--k-muted)">—</span>'}</td>`).join('')).join('')}</tr>`).join('')
        : `<tr><td colspan="${span}" class="mr-empty">${state.rows.length ? 'No employees match these filters.' : 'No employees yet. Upload the employee master in Bulk Onboarding.'}</td></tr>`;
    for (const k of ['All', 'Active', 'Resigned', 'Exited']) {
        const el = document.querySelector(`[data-count="${k}"]`);
        if (el) el.textContent = state.counts[k] || 0;
    }
    $('mrNote').textContent = `Showing ${rows.length} of ${state.counts[state.status] || 0} ${state.status === 'All' ? 'employees' : state.status.toLowerCase() + ' employees'}.`;
}

async function load() {
    $('mrNote').textContent = 'Loading employees…';
    try {
        const res = await fetch(`${API}?status=All`);
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.success) throw new Error(body.error || body.message || `HTTP ${res.status}`);
        state.rows = body.data || [];
        state.counts = body.counts || {};
        render();
    } catch (e) {
        state.rows = [];
        state.counts = {};
        render();
        $('mrNote').textContent = `Could not load the report: ${e.message}`;
    }
}

async function exportCsv() {
    const groups = ['master', 'job', 'finance'].filter(g => state.sections.has(g));
    // The download is recorded first (who, when, which columns, how many people); if it cannot be recorded it does not happen
    try {
        const res = await fetch(`${window.API_BASE || window.location.origin}/api/privacy/export-log`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ what: 'Master Report CSV', filter: state.status, columns: groups, rowCount: visibleRows().length })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
        $('mrNote').textContent = `Download not started: it could not be recorded in the audit log (${e.message}). Try again.`;
        return;
    }
    const header = ['Status', ...groups.flatMap(g => COLUMNS[g].map(([, label]) => label))];
    // long digit strings (account, UAN, ESIC, phone) stay text in Excel, which would otherwise
    // show 5.01E+13 and drop digits past the 15th
    const quote = (v) => { const s = String(v == null ? '' : v); if (/^\d{9,}$/.test(s)) return `"=""${s}"""`; return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
    const lines = [header, ...visibleRows().map(r => [r.status, ...groups.flatMap(g => COLUMNS[g].map(([k]) => (r[g] || {})[k]))])]
        .map(row => row.map(quote).join(','));
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `master-report-${state.status.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

function wire() {
    document.querySelectorAll('.mr-chip').forEach(btn => btn.addEventListener('click', () => {
        state.status = btn.dataset.status;
        document.querySelectorAll('.mr-chip').forEach(b => { const on = b === btn; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
        render();
    }));
    document.querySelectorAll('[data-section]').forEach(box => box.addEventListener('change', () => {
        if (box.checked) state.sections.add(box.dataset.section); else state.sections.delete(box.dataset.section);
        if (!state.sections.size) { box.checked = true; state.sections.add(box.dataset.section); }
        render();
    }));
    let t;
    $('mrSearch').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.search = e.target.value; render(); }, 120); });
    $('mrRefresh').addEventListener('click', load);
    $('mrExport').addEventListener('click', exportCsv);
    if (window.lucide) window.lucide.createIcons();
    load();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
