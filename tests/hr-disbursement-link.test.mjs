/**
 * HR's "Disbursement" menu item used to open payroll-disbursement.html, an old page whose
 * "Maker-Checker Approve", "Enable Bypass & Approve" and "Override" buttons only changed what
 * the screen showed (it then said "Approved!") without approving or paying anything.
 *
 * Salaries are paid from Payslips & Docs -> Pay salaries, where the server enforces the
 * two-person rule. These tests keep every link pointing there and keep the fake buttons gone.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const REAL = 'admin-payroll-documents.html#disbursement';

describe('HR Disbursement link', () => {
    it('no page links to the old disbursement screen', () => {
        const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
        const offenders = pages.filter(f => /href=["']payroll-disbursement\.html/.test(read(f)));
        assert.deepEqual(offenders, []);
    });

    it('every HR page menu opens the real payment page', () => {
        for (const f of ['hrms-dashboard.html', 'hrms-calendar.html', 'hrms-message.html', 'hrms-notification.html', 'hrms-settings.html', 'hrms-workflow-builder.html']) {
            assert.ok(read(f).includes(`href="${REAL}"`), `${f} Disbursement link`);
        }
    });

    it('the old screen has no approve or bypass buttons that only pretend', () => {
        const page = read('payroll-disbursement.html');
        for (const gone of ['Maker-Checker Approve', 'Enable Bypass', 'Force-Resolve', 'enableBypassAndApprove',
            'forceResolveValidationLocks', 'handleMakerCheckerApproval', 'makerCheckerModal', 'toggleMakerCheckerBypass']) {
            assert.ok(!page.includes(gone), `${gone} is still on the page`);
        }
    });
});
