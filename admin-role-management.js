// Roles & Access: everyone in the organisation and the role each holds (GET /api/admin/org-members),
// changed one person at a time (PATCH /api/admin/org-members/:uid/role). The server enforces every
// rule (own role, last super admin, tenant); the page explains them up front instead of failing.
import "./firebase-config.js"; // signs /api requests with the user's token

const BASE = `${window.API_BASE || window.location.origin}/api/admin/org-members`;

// What each role means. `key` groups legacy spellings (e.g. "HRMS", "Super Admin") with the role
// the server would treat them as, so a person is never shown under the wrong role.
const ROLES = [
    { value: 'super_admin', label: 'Super Admin', blurb: 'Full control', cls: 'r-super', icon: 'crown', caps: ['yes', 'yes', 'yes', 'yes', 'yes'] },
    { value: 'hr_admin', label: 'HR Admin', blurb: 'Day-to-day HR', cls: 'r-hr', icon: 'briefcase', caps: ['yes', 'yes', 'yes', 'no', 'no'] },
    { value: 'hr_payroll', label: 'Payroll Specialist', blurb: 'Payroll operations', cls: 'r-payroll', icon: 'wallet', caps: ['yes', 'yes', 'yes', 'no', 'no'] },
    { value: 'manager', label: 'Reporting Manager', blurb: 'Their own team', cls: 'r-manager', icon: 'users', caps: ['part', 'no', 'no', 'no', 'no'] },
    { value: 'auditor', label: 'Auditor', blurb: 'View only - safe for an accountant or reviewer', cls: 'r-auditor', icon: 'eye', caps: ['yes', 'no', 'no', 'no', 'no'] },
    { value: 'employee', label: 'Employee', blurb: 'Their own record', cls: 'r-employee', icon: 'user', caps: ['part', 'no', 'no', 'no', 'no'] }
];
const CAPS = ['View data', 'Run payroll', 'Approve & pay', 'Payment account', 'Manage roles'];
const PART = { manager: 'Team only', employee: 'Own record only' };
const ALIASES = { superadmin: 'super_admin', hradmin: 'hr_admin', hrms: 'hr_admin', hr: 'hr_admin', hrpayroll: 'hr_payroll', payroll: 'hr_payroll',
    payrollspecialist: 'hr_payroll', manager: 'manager', reportingmanager: 'manager', auditor: 'auditor', employee: 'employee' };
const norm = (r) => String(r || '').toLowerCase().replace(/[\s_-]+/g, '');
const roleKey = (r) => ALIASES[norm(r)] || null;
const roleOf = (r) => ROLES.find(x => x.value === roleKey(r));
const roleLabel = (r) => (roleOf(r) || {}).label || String(r || 'No role');

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (name) => String(name || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

let STATE = { members: [], roles: [], you: null, superAdminCount: 0 };
let filter = 'all';

async function api(url, options = {}) {
    const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) throw new Error(body.error || `Request failed (HTTP ${res.status})`);
    return body;
}

let toastTimer = null;
function toast(kind, text) {
    const t = $('rmToast');
    t.className = 'rm-toast ' + kind; t.textContent = text; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}
function banner(text) { const b = $('rmBanner'); b.hidden = !text; b.className = 'rm-banner bad'; b.textContent = text || ''; }

// Why a role cannot be changed here - each reason shown, never a silently dead control.
function lockReason(m) {
    if (m.uid && m.uid === STATE.you) return 'You cannot change your own role';
    if (!m.hasLogin || !m.uid) return 'Issue a login first';
    if (roleKey(m.role) === 'super_admin' && STATE.superAdminCount <= 1) return 'Only super admin - promote someone else first';
    return '';
}

function renderStats() {
    const m = STATE.members;
    const withLogin = m.filter(x => x.hasLogin).length;
    $('stPeople').textContent = m.length;
    $('stLogin').textContent = withLogin;
    $('stSuper').textContent = STATE.superAdminCount;
    $('stPending').textContent = m.length - withLogin;
    $('rmCount').textContent = m.length ? `${m.length} ${m.length === 1 ? 'person' : 'people'} in your organisation` : 'Nobody in this organisation yet';
}

function renderFilters() {
    const count = (k) => STATE.members.filter(m => roleKey(m.role) === k).length;
    const items = [['all', 'Everyone', STATE.members.length],
        ...ROLES.map(r => [r.value, r.label, count(r.value)]).filter(([, , n]) => n > 0),
        ['nologin', 'No login', STATE.members.filter(m => !m.hasLogin).length]];
    if (!items.some(([k]) => k === filter)) filter = 'all';
    $('rmFilters').innerHTML = items.filter(([k, , n]) => k === 'all' || n > 0).map(([k, label, n]) =>
        `<button type="button" role="tab" class="rm-filter${k === filter ? ' active' : ''}" aria-selected="${k === filter}" data-f="${k}">${esc(label)}<i>${n}</i></button>`).join('');
}

function renderList() {
    const q = $('rmSearch').value.trim().toLowerCase();
    const list = STATE.members.filter(m =>
        (filter === 'all' || (filter === 'nologin' ? !m.hasLogin : roleKey(m.role) === filter)) &&
        (!q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)));
    if (!list.length) {
        $('rmList').innerHTML = `<div class="rm-empty"><i data-lucide="search-x"></i><div>${STATE.members.length ? 'Nobody matches that search.' : 'No people in this organisation yet. Add them from Bulk Onboarding.'}</div></div>`;
        return;
    }
    $('rmList').innerHTML = list.map(m => {
        const r = roleOf(m.role);
        const why = lockReason(m);
        const known = Boolean(r);
        // A role the list does not know (an old spelling) stays selected as itself, not as "Employee".
        const opts = (known ? '' : `<option value="${esc(m.role)}" selected>${esc(m.role || 'No role')} (current)</option>`) +
            STATE.roles.map(o => `<option value="${esc(o.value)}"${known && o.value === r.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
        return `<div class="rm-row">
            <div class="rm-person"><span class="rm-avatar ${r ? r.cls : 'r-other'}">${esc(initials(m.name))}</span>
                <div style="min-width:0"><div class="rm-name">${esc(m.name)}${m.uid && m.uid === STATE.you ? '<span class="rm-you">You</span>' : ''}</div>
                <div class="rm-email">${esc(m.email)}</div></div></div>
            <div><div class="rm-role"><select data-uid="${esc(m.uid || '')}" data-prev="${esc(known ? r.value : m.role)}" data-name="${esc(m.name)}" aria-label="Role for ${esc(m.name)}"${why ? ' disabled' : ''}>${opts}</select></div>
                ${why ? `<div class="rm-lock"><i data-lucide="lock"></i>${esc(why)}</div>` : ''}</div>
            <span class="rm-pill ${m.hasLogin ? 'on' : 'off'}">${m.hasLogin ? 'Active login' : 'No login yet'}</span>
        </div>`;
    }).join('');
}

function renderRoles() {
    const count = (k) => STATE.members.filter(m => roleKey(m.role) === k).length;
    $('rmRoles').innerHTML = ROLES.map(r => `<article class="rm-role-card">
        <div class="rm-role-top"><span class="rm-avatar ${r.cls}"><i data-lucide="${r.icon}"></i></span>
            <div><b>${esc(r.label)}</b><small>${esc(r.blurb)}</small></div>
            <span class="rm-role-count" title="People with this role">${STATE.members.length ? count(r.value) : '–'}</span></div>
        <ul class="rm-caps">${r.caps.map((c, i) => `<li class="${c}"><i data-lucide="${c === 'yes' ? 'check-circle-2' : c === 'part' ? 'circle-dot' : 'x-circle'}"></i>${esc(c === 'part' && i === 0 ? PART[r.value] : CAPS[i])}</li>`).join('')}</ul>
    </article>`).join('');
}

function renderAll() { renderStats(); renderFilters(); renderList(); renderRoles(); }

// ---- confirming a change ----
let pending = null;
function askConfirm(sel) {
    const next = sel.value, prev = sel.dataset.prev, name = sel.dataset.name;
    const to = roleOf(next), from = roleOf(prev);
    const toSuper = next === 'super_admin';
    $('rmModalTitle').textContent = toSuper ? `Make ${name} a Super Admin?` : `Change ${name}'s role?`;
    $('rmFrom').className = from ? from.cls : 'r-other'; $('rmFrom').textContent = roleLabel(prev);
    $('rmTo').className = to ? to.cls : 'r-other'; $('rmTo').textContent = roleLabel(next);
    $('rmModalText').textContent = toSuper
        ? 'They will have full control of this organisation, including payroll, the payment account and everyone\'s roles.'
        : 'This takes effect the next time they sign in.';
    $('rmModalIcon').className = 'rm-modal-icon' + (toSuper ? ' warn' : '');
    $('rmConfirm').textContent = toSuper ? 'Yes, make Super Admin' : 'Change role';
    pending = sel;
    $('rmModal').hidden = false;
    $('rmConfirm').focus();
}
function closeConfirm(revert) {
    if (revert && pending) pending.value = pending.dataset.prev;
    $('rmModal').hidden = true;
    const sel = pending; pending = null;
    return sel;
}

async function applyChange() {
    const sel = closeConfirm(false);
    if (!sel) return;
    const next = sel.value;
    sel.disabled = true;
    $('rmConfirm').disabled = true;
    try {
        await api(`${BASE}/${encodeURIComponent(sel.dataset.uid)}/role`, { method: 'PATCH', body: JSON.stringify({ role: next }) });
        toast('ok', `${sel.dataset.name} is now ${roleLabel(next)}. It applies when they next sign in.`);
        await load(false);   // counts and locks change, so re-read rather than guess
    } catch (err) {
        sel.value = sel.dataset.prev;   // refused: the row must not look changed
        sel.disabled = false;
        toast('bad', err.message);
    } finally {
        $('rmConfirm').disabled = false;
    }
}

async function load(first = true) {
    const btn = $('rmRefresh');
    btn.disabled = true;
    try {
        const out = await api(BASE);
        STATE = { members: out.members || [], roles: out.assignableRoles || [], you: out.you, superAdminCount: out.superAdminCount || 0 };
        banner('');
        renderAll();
    } catch (err) {
        banner(`Could not load your organisation's people: ${err.message}`);
        if (first) {
            $('rmList').innerHTML = '<div class="rm-empty"><i data-lucide="cloud-off"></i><div>People could not be loaded. Try Refresh.</div></div>';
            $('rmCount').textContent = 'Not loaded';
            renderRoles();
        }
    } finally {
        btn.disabled = false;
    }
}

$('rmSearch').addEventListener('input', renderList);
$('rmFilters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    filter = b.dataset.f; renderFilters(); renderList();
});
$('rmList').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-uid]');
    if (sel && sel.value !== sel.dataset.prev) askConfirm(sel);
});
$('rmRefresh').addEventListener('click', () => load(false));
$('rmCancel').addEventListener('click', () => closeConfirm(true));
$('rmConfirm').addEventListener('click', applyChange);
$('rmModal').addEventListener('click', (e) => { if (e.target === $('rmModal')) closeConfirm(true); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('rmModal').hidden) closeConfirm(true); });

renderRoles();
load();
