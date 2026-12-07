/**
 * Onboarding rule checks: values in uploaded templates that are outside the expected statutory
 * rules (PF %, ESI %, TDS %, NPS %, any percentage over 100). These are not parse errors - the file
 * is well formed - but saving them would put wrong deductions into payroll and filings, so the
 * upload stops with a clear error. An admin may override at their own risk after a confirmation;
 * the override (who, when, why, which values) is stamped on every affected record.
 *
 * Rates are percentages as the templates hold them (12 means 12%).
 * Browser: window.KylrxRuleChecks (+ window.KylrxRuleGuard for the confirmation flow). Node: require().
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.KylrxRuleChecks = api;
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const num = (v) => {
        if (typeof v === 'number') return Number.isFinite(v) ? v : null;
        if (typeof v !== 'string') return null;
        const s = v.trim().replace(/%$/, '').trim();
        if (!/^-?\d+(\.\d+)?$/.test(s)) return null; // slabs and words are not checked here
        return Number(s);
    };
    const key = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');

    // Rules for a statutory compliance row, chosen by its compliance code / name
    const SCHEMES = [
        { test: /\b(E?PF|EPFO|PROVIDENT)\b|^E?PF/i, name: 'PF', employee: { allowed: [10, 12], expected: '12% (10% for notified establishments)' }, employer: { allowed: [10, 12], expected: '12% (10% for notified establishments)' } },
        { test: /\bESIC?\b|^ESI|STATE INSURANCE/i, name: 'ESI', employee: { allowed: [0.75], expected: '0.75%' }, employer: { allowed: [3.25], expected: '3.25%' } },
        { test: /\bTDS\b|^TDS|TAX DEDUCTED/i, name: 'TDS', employee: { min: 0, max: 30, expected: 'between 0% and 30%' }, employer: { min: 0, max: 0, expected: '0% (TDS has no employer share)', skipZero: true } },
        { test: /\bNPS\b|^NPS|PENSION SYSTEM/i, name: 'NPS', employee: { min: 0, max: 20, expected: 'between 0% and 20%' }, employer: { min: 0, max: 14, expected: 'at most 14%' } }
    ];

    // Field-name rules for any template (salary, payroll components, finance, NPS, EPFO, ESIC ...)
    const FIELD_RULES = [
        { match: (k) => /tds/.test(k) && /(rate|pct|percent|percentage)$/.test(k), min: 0, max: 30, label: 'TDS %', expected: 'between 0% and 30%' },
        { match: (k) => /^(e?pf|epfo)/.test(k) && /(employee|ee)/.test(k) && /(rate|pct|percent|percentage)$/.test(k), allowed: [10, 12], label: 'PF employee %', expected: '12% (10% for notified establishments)' },
        { match: (k) => /^(e?pf|epfo)/.test(k) && /(employer|er)/.test(k) && /(rate|pct|percent|percentage)$/.test(k), allowed: [10, 12], label: 'PF employer %', expected: '12% (10% for notified establishments)' },
        { match: (k) => /^esic?/.test(k) && /(employee|ee)/.test(k) && /(rate|pct|percent|percentage)$/.test(k), allowed: [0.75], label: 'ESI employee %', expected: '0.75%' },
        { match: (k) => /^esic?/.test(k) && /(employer|er)/.test(k) && /(rate|pct|percent|percentage)$/.test(k), allowed: [3.25], label: 'ESI employer %', expected: '3.25%' },
        { match: (k) => /(employer|^er)/.test(k) && /(contributionpercent|percentage|erpct)$/.test(k) && /nps|employercontributionpercent|employerpercentage/.test(k), min: 0, max: 14, label: 'NPS employer %', expected: 'at most 14%' },
        { match: (k) => /(pct|percent|percentage)$/.test(k), min: 0, max: 100, label: 'Percentage', expected: 'between 0% and 100%' }
    ];

    function outside(value, rule) {
        if (rule.skipZero && value === 0) return false;
        if (rule.allowed) return !rule.allowed.some(a => Math.abs(a - value) < 1e-9);
        return value < rule.min || value > rule.max;
    }

    function rowLabel(doc, index) {
        return doc.complianceCode || doc.employeeId || doc.componentCode || doc.code || doc.id || `Row ${index + 1}`;
    }

    function checkStatutoryRow(doc, index, issues) {
        const ident = `${doc.complianceCode || ''} ${doc.complianceName || ''}`.trim();
        if (!ident || doc.isApplicable === false) return;
        const scheme = SCHEMES.find(s => s.test.test(ident));
        if (!scheme) return;
        for (const side of ['employee', 'employer']) {
            const field = side === 'employee' ? 'employeeContributionRate' : 'employerContributionRate';
            const value = num(doc[field]);
            if (value === null) continue;
            const rule = scheme[side];
            if (outside(value, rule)) {
                issues.push({ index, record: rowLabel(doc, index), field, label: `${scheme.name} ${side} %`, value, expected: rule.expected,
                    message: `${rowLabel(doc, index)}: ${scheme.name} ${side} rate is ${value}%, expected ${rule.expected}.` });
            }
        }
    }

    function checkFields(obj, index, label, issues, seen, path) {
        if (!obj || typeof obj !== 'object' || path.split('.').length > 3) return;
        for (const [k, v] of Object.entries(obj)) {
            if (v && typeof v === 'object' && !Array.isArray(v)) { checkFields(v, index, label, issues, seen, path ? `${path}.${k}` : k); continue; }
            const value = num(v);
            if (value === null) continue;
            const kk = key(k);
            const rule = FIELD_RULES.find(r => r.match(kk));
            if (!rule || !outside(value, rule)) continue;
            const field = path ? `${path}.${k}` : k;
            if (seen.has(field)) continue;
            seen.add(field);
            issues.push({ index, record: label, field, label: rule.label, value, expected: rule.expected,
                message: `${label}: ${rule.label} (${field}) is ${value}%, expected ${rule.expected}.` });
        }
    }

    /** Every value in docs that breaks an expected rule. kind is the template, e.g. 'statutory'. */
    function checkDocs(kind, docs) {
        const issues = [];
        (Array.isArray(docs) ? docs : []).forEach((doc, index) => {
            if (!doc || typeof doc !== 'object') return;
            const before = issues.length;
            if (kind === 'statutory') checkStatutoryRow(doc, index, issues);
            const seen = new Set(issues.slice(before).map(i => i.field));
            checkFields(doc, index, rowLabel(doc, index), issues, seen, '');
        });
        return issues;
    }

    /** Stamp the override on the records it covers. Records without an issue are returned unchanged. */
    function applyOverride(docs, issues, { by, reason, at } = {}) {
        const byIndex = new Map();
        issues.forEach(i => { if (!byIndex.has(i.index)) byIndex.set(i.index, []); byIndex.get(i.index).push(i); });
        return docs.map((d, idx) => byIndex.has(idx)
            ? { ...d, ruleOverride: { overriddenBy: by || 'unknown', reason: String(reason || '').trim(), overriddenAt: at || new Date().toISOString(),
                values: byIndex.get(idx).map(i => ({ field: i.field, value: i.value, expected: i.expected })) } }
            : d);
    }

    return { checkDocs, applyOverride, SCHEMES, FIELD_RULES };
}));

// Confirmation flow (browser only): stop, show the errors, and let the admin override at their own risk.
(function () {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function currentUser() {
        try {
            const a = window.firebaseAuth || (window.KylrxFirebase && window.KylrxFirebase.auth);
            const u = a && a.currentUser;
            if (u) return u.email || u.uid;
        } catch (e) { /* not signed in in this context */ }
        try { return localStorage.getItem('userEmail') || localStorage.getItem('kylrx_user_email') || 'admin'; } catch (e) { return 'admin'; }
    }

    function modal(html) {
        const overlay = document.createElement('div');
        overlay.className = 'kylrx-rule-guard';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px;';
        overlay.innerHTML = `<div style="background:var(--k-surface,#fff);color:var(--k-text,#111);border:1px solid var(--k-border,#ddd);border-radius:16px;max-width:640px;width:100%;max-height:88vh;overflow:auto;padding:22px 24px;box-shadow:0 20px 60px rgba(0,0,0,.35);">${html}</div>`;
        document.body.appendChild(overlay);
        return overlay;
    }

    /**
     * Resolves with the docs to save (stamped with the override when one was accepted) or null when
     * the admin chose to fix the file. Docs without issues resolve straight away.
     */
    function review(kind, docs, { title } = {}) {
        const checks = window.KylrxRuleChecks;
        const issues = checks ? checks.checkDocs(kind, docs) : [];
        if (!issues.length) return Promise.resolve(docs);
        const shown = issues.slice(0, 50);
        return new Promise((resolve) => {
            const overlay = modal(`
                <h3 style="margin:0 0 6px;font-size:1.1rem;color:var(--k-danger-text,#b91c1c);">${esc(title || 'Values outside the expected rules')}</h3>
                <p style="margin:0 0 12px;color:var(--k-text-2,#444);font-size:.9rem;">${issues.length} value${issues.length === 1 ? '' : 's'} in this file break the statutory rules. Nothing has been saved. Correct the file and upload it again, or override if you are sure these values are right.</p>
                <ul style="margin:0 0 16px;padding-left:18px;font-size:.85rem;line-height:1.55;">${shown.map(i => `<li>${esc(i.message)}</li>`).join('')}${issues.length > shown.length ? `<li>and ${issues.length - shown.length} more</li>` : ''}</ul>
                <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
                    <button type="button" data-act="override" style="padding:9px 14px;border-radius:10px;border:1px solid var(--k-danger-border,#fca5a5);background:transparent;color:var(--k-danger-text,#b91c1c);font-weight:700;cursor:pointer;">Override at my own risk</button>
                    <button type="button" data-act="fix" style="padding:9px 14px;border-radius:10px;border:none;background:var(--k-accent,#2563eb);color:var(--k-on-accent,#fff);font-weight:700;cursor:pointer;">Fix the file</button>
                </div>`);
            const close = (value) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
            const onKey = (e) => { if (e.key === 'Escape') close(null); };
            document.addEventListener('keydown', onKey);
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) return close(null);
                const act = e.target.closest && e.target.closest('[data-act]');
                if (!act) return;
                if (act.dataset.act === 'fix') return close(null);
                overlay.remove();
                document.removeEventListener('keydown', onKey);
                confirmOverride(kind, docs, issues).then(resolve);
            });
        });
    }

    function confirmOverride(kind, docs, issues) {
        return new Promise((resolve) => {
            const overlay = modal(`
                <h3 style="margin:0 0 8px;font-size:1.1rem;color:var(--k-warning-text,#b45309);">Confirm override</h3>
                <p style="margin:0 0 10px;font-size:.9rem;color:var(--k-text-2,#444);">Payroll deductions, payslips and statutory filings will use these ${issues.length} value${issues.length === 1 ? '' : 's'} as uploaded. Wrong rates can lead to under- or over-deduction, penalties and interest. The override is recorded against your name.</p>
                <label style="display:block;font-size:.8rem;font-weight:700;margin:12px 0 4px;">Reason for the override</label>
                <textarea data-reason rows="3" style="width:100%;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid var(--k-border,#ccc);background:var(--k-bg,#fff);color:var(--k-text,#111);font:inherit;" placeholder="e.g. Notified establishment, PF at 10% approved by EPFO"></textarea>
                <label style="display:flex;gap:8px;align-items:flex-start;margin:12px 0 16px;font-size:.85rem;"><input type="checkbox" data-ack style="margin-top:3px;"> I understand the risk and accept responsibility for these values.</label>
                <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;">
                    <button type="button" data-act="back" style="padding:9px 14px;border-radius:10px;border:1px solid var(--k-border,#ccc);background:transparent;color:var(--k-text,#111);font-weight:700;cursor:pointer;">Cancel</button>
                    <button type="button" data-act="accept" disabled style="padding:9px 14px;border-radius:10px;border:none;background:var(--k-danger,#dc2626);color:var(--k-on-danger,#fff);font-weight:700;cursor:pointer;opacity:.5;">Save with override</button>
                </div>`);
            const reason = overlay.querySelector('[data-reason]');
            const ack = overlay.querySelector('[data-ack]');
            const accept = overlay.querySelector('[data-act="accept"]');
            const sync = () => { const ok = ack.checked && reason.value.trim().length >= 5; accept.disabled = !ok; accept.style.opacity = ok ? '1' : '.5'; };
            reason.addEventListener('input', sync);
            ack.addEventListener('change', sync);
            const close = (value) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
            const onKey = (e) => { if (e.key === 'Escape') close(null); };
            document.addEventListener('keydown', onKey);
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) return close(null);
                const act = e.target.closest && e.target.closest('[data-act]');
                if (!act) return;
                if (act.dataset.act === 'back') return close(null);
                if (act.dataset.act === 'accept' && !accept.disabled) {
                    const stamped = window.KylrxRuleChecks.applyOverride(docs, issues, { by: currentUser(), reason: reason.value });
                    try { window.dispatchEvent(new CustomEvent('kylrx:rule-override', { detail: { kind, issues, by: currentUser(), reason: reason.value.trim() } })); } catch (err) { /* ignore */ }
                    close(stamped);
                }
            });
            setTimeout(() => reason.focus(), 0);
        });
    }

    window.KylrxRuleGuard = { review };
}());
