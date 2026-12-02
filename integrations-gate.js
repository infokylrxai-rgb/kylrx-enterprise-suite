/**
 * Optional add-ons are shown only to organizations that turned them on.
 *
 * Recruitment (the AI Recruitment Copilot, candidate pipeline and its charts) is an
 * integration a customer may add, not part of the core HRMS. Anything marked
 * data-integration="recruitment" is hidden unless organizations/{orgId}.integrations.recruitment
 * .enabled is true (switched in Settings > Integrations by the super admin, through
 * POST /api/integrations/recruitment/toggle). Elements marked data-integration-off="recruitment"
 * show only while it is off - a short note saying where to turn it on.
 */
import { db, doc, getDoc, tenantReady, getActiveOrgId } from './firebase-config.js';

const STYLE_ID = 'kylrxIntegrationGate';

function applyGate(enabled) {
    for (const el of document.querySelectorAll('[data-integration="recruitment"]')) el.hidden = !enabled;
    for (const el of document.querySelectorAll('[data-integration-off="recruitment"]')) el.hidden = enabled;
    document.documentElement.setAttribute('data-recruitment', enabled ? 'on' : 'off');
    try { window.dispatchEvent(new CustomEvent('kylrx-integrations', { detail: { recruitment: enabled } })); } catch (_) { /* old browser */ }
}

// hidden until known, so a turned-off add-on never flashes on screen
if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = 'html:not([data-recruitment="on"]) [data-integration="recruitment"]{display:none !important}';
    document.head.appendChild(st);
}

export async function recruitmentEnabled() {
    await tenantReady;
    const orgId = getActiveOrgId();
    if (!orgId) return false;
    try {
        const snap = await getDoc(doc(db, 'organizations', orgId));
        const r = snap.exists() && snap.data().integrations && snap.data().integrations.recruitment;
        return !!(r && r.enabled === true);
    } catch (err) {
        console.warn('[integrations] could not read the add-on settings; recruitment stays hidden:', err.message);
        return false;
    }
}

window.KylrxIntegrations = { recruitmentEnabled };
recruitmentEnabled().then(applyGate);
