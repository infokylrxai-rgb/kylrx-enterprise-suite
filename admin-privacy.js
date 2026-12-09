/**
 * Privacy (DPDP) page for admin and HR: employees' data requests, erasure after exit, the breach
 * register with its 72-hour clock, and the grievance officer / retention settings.
 * Everything goes through /api/privacy, which checks the role and writes the audit log.
 */
// Loaded first: it adds the signed-in user's token to /api calls
import './firebase-config.js';

const API = `${window.API_BASE || window.location.origin}/api/privacy`;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');

async function api(path, options = {}) {
    const res = await fetch(API + path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
}
function note(id, text, bad) { const el = $(id); el.textContent = text; el.classList.toggle('bad', !!bad); }

let requestTypes = {};

// ── Settings ────────────────────────────────────────────────────────────────
async function loadSettings() {
    try {
        const { settings, requestTypes: types } = await api('/settings');
        requestTypes = types || {};
        $('gName').value = settings.grievanceOfficerName;
        $('gEmail').value = settings.grievanceOfficerEmail;
        $('gPhone').value = settings.grievanceOfficerPhone;
        $('gRetention').value = settings.retentionDays;
        note('settingsNote', settings.grievanceOfficerEmail ? '' : 'Name a grievance officer: employees see this contact on their Privacy page.', !settings.grievanceOfficerEmail);
    } catch (e) { note('settingsNote', `Could not load the settings: ${e.message}`, true); }
}
async function saveSettings(ev) {
    ev.preventDefault();
    try {
        await api('/settings', { method: 'PUT', body: JSON.stringify({
            grievanceOfficerName: $('gName').value, grievanceOfficerEmail: $('gEmail').value,
            grievanceOfficerPhone: $('gPhone').value, retentionDays: Number($('gRetention').value)
        }) });
        note('settingsNote', 'Saved.');
        loadRetention();
    } catch (e) { note('settingsNote', e.message, true); }
}

// ── Requests ────────────────────────────────────────────────────────────────
async function loadRequests() {
    const body = $('reqBody');
    try {
        const { requests } = await api('/requests');
        const open = requests.filter(r => !['Completed', 'Rejected'].includes(r.status)).length;
        $('reqCount').textContent = open;
        if (!requests.length) { body.innerHTML = '<tr><td colspan="6" class="pv-empty">No requests yet.</td></tr>'; return; }
        body.innerHTML = requests.map(r => `
            <tr>
                <td>${esc(day(r.createdAt))}</td>
                <td><strong>${esc(r.requesterName || r.requesterEmail)}</strong><div class="pv-sub">${esc(r.requesterEmail)}</div></td>
                <td>${esc((r.type || '').replace('_', ' '))}<div class="pv-sub">${esc(r.details)}</div>${r.response ? `<div class="pv-sub"><em>Answer:</em> ${esc(r.response)}</div>` : ''}</td>
                <td><span class="pv-badge s-${esc(r.status.replace(/\s/g, ''))}">${esc(r.status)}</span></td>
                <td class="${r.overdue ? 'pv-overdue' : ''}">${esc(day(r.dueBy))}${r.overdue ? ' · overdue' : ''}</td>
                <td>${['Completed', 'Rejected'].includes(r.status) ? '' : `
                    <button class="btn btn-outline pv-small" data-req="${esc(r.id)}" data-status="In progress">Start</button>
                    <button class="btn btn-primary pv-small" data-req="${esc(r.id)}" data-status="Completed">Complete</button>
                    <button class="btn btn-outline pv-small" data-req="${esc(r.id)}" data-status="Rejected">Reject</button>`}</td>
            </tr>`).join('');
    } catch (e) { body.innerHTML = `<tr><td colspan="6" class="pv-empty bad">Could not load the requests: ${esc(e.message)}</td></tr>`; }
}
async function answerRequest(id, status) {
    let response = '';
    if (status !== 'In progress') {
        response = prompt(status === 'Completed'
            ? 'What was done? The employee sees this answer.'
            : 'Why is the request declined? The employee sees this answer (for example, a legal duty to keep the record).');
        if (response === null) return;
    }
    try { await api(`/requests/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status, response }) }); loadRequests(); }
    catch (e) { alert(e.message); }
}

// ── Retention ───────────────────────────────────────────────────────────────
async function loadRetention() {
    const body = $('retBody');
    try {
        const { people, retentionDays, keepNote } = await api('/retention');
        $('retNote').textContent = `Personal details of exited employees are erased ${retentionDays} days after their last day. ${keepNote}`;
        $('retCount').textContent = people.filter(p => p.due).length;
        if (!people.length) { body.innerHTML = '<tr><td colspan="5" class="pv-empty">No exited employees waiting for erasure.</td></tr>'; return; }
        body.innerHTML = people.map(p => `
            <tr>
                <td><strong>${esc(p.name)}</strong><div class="pv-sub">${esc(p.employeeId)}</div></td>
                <td>${esc(p.exitDate) || '<span class="pv-sub">not recorded</span>'}</td>
                <td>${esc(p.dueOn) || '-'}</td>
                <td>${p.due ? '<span class="pv-badge s-Open">Due</span>' : '<span class="pv-badge s-Completed">Retained</span>'}</td>
                <td><button class="btn ${p.due ? 'btn-primary' : 'btn-outline'} pv-small" data-erase="${esc(p.id)}" data-due="${p.due ? 1 : 0}" data-name="${esc(p.name)}">Erase personal details</button></td>
            </tr>`).join('');
    } catch (e) { body.innerHTML = `<tr><td colspan="5" class="pv-empty bad">Could not load the list: ${esc(e.message)}</td></tr>`; }
}
async function erase(id, due, name) {
    let reason = '';
    if (!due) {
        reason = prompt(`${name} is still inside the retention period. Why erase now? (for example: the employee asked for erasure)`);
        if (reason === null) return;
    }
    if (!confirm(`Erase the personal details of ${name}? Phone, address, contacts, family, bank details and documents are removed. This cannot be undone.`)) return;
    try { await api(`/retention/${encodeURIComponent(id)}/erase`, { method: 'POST', body: JSON.stringify({ reason }) }); loadRetention(); }
    catch (e) { alert(e.message); }
}

// ── Incidents ───────────────────────────────────────────────────────────────
function stepButton(inc, key, label) {
    const at = inc[key + 'At'];
    return at ? `<span class="pv-step done">✓ ${esc(label)} · ${esc(when(at))}</span>`
        : `<button class="btn btn-outline pv-small" data-inc="${esc(inc.id)}" data-step="${key}">Mark: ${esc(label)}</button>`;
}
async function loadIncidents() {
    const list = $('incList');
    try {
        const { incidents } = await api('/incidents');
        $('incCount').textContent = incidents.filter(i => i.status !== 'Closed').length;
        if (!incidents.length) { list.innerHTML = '<p class="pv-empty">No incidents recorded.</p>'; return; }
        list.innerHTML = incidents.map(i => `
            <div class="pv-incident ${i.overdue ? 'overdue' : ''}">
                <div class="pv-inc-head">
                    <div><strong>${esc(i.title)}</strong> <span class="pv-badge s-${esc(i.status)}">${esc(i.status)}</span>
                        <div class="pv-sub">Became aware ${esc(when(i.detectedAt))}${i.affectedCount != null ? ` · ${esc(i.affectedCount)} people affected` : ''}${i.dataCategories ? ` · ${esc(i.dataCategories)}` : ''}</div></div>
                    <div class="pv-clock ${i.overdue ? 'pv-overdue' : ''}">${i.steps.detailedReport ? 'Board report sent' : (i.overdue ? `Board report overdue by ${Math.abs(i.hoursLeft)} h` : `Board report due in ${i.hoursLeft} h`)}<div class="pv-sub">deadline ${esc(when(i.deadline))}</div></div>
                </div>
                ${i.description ? `<p class="pv-desc">${esc(i.description)}</p>` : ''}
                <div class="pv-steps">
                    ${stepButton(i, 'boardIntimated', 'Board intimated')}
                    ${i.peopleNotifiedAt ? `<span class="pv-step done">✓ Affected people told · ${esc(when(i.peopleNotifiedAt))}</span>` : ''}
                    <button class="btn btn-outline pv-small" data-notify="${esc(i.id)}">Notify affected people</button>
                    ${stepButton(i, 'detailedReport', 'Detailed report sent (72 h)')}
                    ${i.status !== 'Closed' ? `<select class="pv-small" data-incstatus="${esc(i.id)}">${['Open', 'Contained', 'Reported', 'Closed'].map(s => `<option ${s === i.status ? 'selected' : ''}>${s}</option>`).join('')}</select>` : ''}
                </div>
                <details class="pv-log"><summary>History</summary>${(i.log || []).map(l => `<div class="pv-sub">${esc(when(l.at))} · ${esc(l.note)}</div>`).join('')}</details>
            </div>`).join('');
    } catch (e) { list.innerHTML = `<p class="pv-empty bad">Could not load the incidents: ${esc(e.message)}</p>`; }
}
async function patchIncident(id, payload) {
    try { await api(`/incidents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }); loadIncidents(); }
    catch (e) { alert(e.message); }
}
async function recordIncident(ev) {
    ev.preventDefault();
    const f = ev.target;
    try {
        await api('/incidents', { method: 'POST', body: JSON.stringify({
            title: f.title.value, detectedAt: f.detectedAt.value ? new Date(f.detectedAt.value).toISOString() : undefined,
            description: f.description.value, dataCategories: f.dataCategories.value, affectedCount: f.affectedCount.value,
            likelyImpact: f.likelyImpact.value, mitigation: f.mitigation.value
        }) });
        f.reset();
        $('incForm').hidden = true;
        loadIncidents();
    } catch (e) { alert(e.message); }
}
function notifyPeople(id) {
    const message = prompt('Notice to the affected people. Say what happened and when, what data, the likely effect, what you have done, what they can do, and whom to contact:');
    if (message === null) return;
    const who = prompt('Employee ids of the affected people, separated by commas. Leave empty to notify everyone in the organization.');
    if (who === null) return;
    const userIds = who.split(',').map(s => s.trim()).filter(Boolean);
    patchIncident(id, { notify: { message, userIds, everyone: !userIds.length } });
}

function wire() {
    $('settingsForm').addEventListener('submit', saveSettings);
    $('incForm').addEventListener('submit', recordIncident);
    $('incNew').addEventListener('click', () => { $('incForm').hidden = !$('incForm').hidden; });
    document.addEventListener('click', (ev) => {
        const t = ev.target.closest('button');
        if (!t) return;
        if (t.dataset.req) answerRequest(t.dataset.req, t.dataset.status);
        else if (t.dataset.erase) erase(t.dataset.erase, t.dataset.due === '1', t.dataset.name);
        else if (t.dataset.step) patchIncident(t.dataset.inc, { [t.dataset.step]: true });
        else if (t.dataset.notify) notifyPeople(t.dataset.notify);
    });
    document.addEventListener('change', (ev) => {
        if (ev.target.dataset && ev.target.dataset.incstatus) patchIncident(ev.target.dataset.incstatus, { status: ev.target.value });
    });
    document.querySelectorAll('.pv-tab').forEach(b => b.addEventListener('click', () => {
        document.querySelectorAll('.pv-tab').forEach(x => x.classList.toggle('active', x === b));
        document.querySelectorAll('.pv-panel').forEach(p => { p.hidden = p.id !== b.dataset.panel; });
    }));
}

wire();
loadSettings();
loadRequests();
loadRetention();
loadIncidents();
