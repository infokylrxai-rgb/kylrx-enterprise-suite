/**
 * Pages stay usable when data is missing or slow - found by pressing every button with an
 * answer that lacked parts (no records yet, no rules saved, a slow server):
 *
 *  - Document Templates waited for the server behind a spinner; it now draws the saved (or
 *    standard) templates at once and refreshes in the background.
 *  - Inactivity Monitor, Leave Management, TVC Workforce Monitor, Operations, Analytics
 *    Builder and Payroll Documents stopped with "Cannot read properties of undefined" when an
 *    answer lacked a list or a total; the Workflow Builder lost its open workflow after a save
 *    whose answer did not carry it back, and every button then failed.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('Document Templates appear without waiting for the server', () => {
  it('the standard set ships with the page and loads before the page script', () => {
    const html = read('admin-document-templates.html');
    const std = html.indexOf('assets/document-templates-standard.js');
    assert.ok(std > -1, 'standard templates are not loaded');
    assert.ok(std < html.indexOf('<script src="admin-document-templates.js'), 'they must load before the page script');
    const ctx = { window: {} };
    vm.runInNewContext(read('assets/document-templates-standard.js'), ctx);
    const list = ctx.window.KYLRX_STANDARD_TEMPLATES;
    assert.ok(Array.isArray(list) && list.length >= 10, 'expected the standard templates');
    for (const t of list) for (const k of ['key', 'name', 'category']) assert.ok(t[k], `standard template lacks ${k}`);
    assert.ok(!/"orgId"/.test(read('assets/document-templates-standard.js')), 'no organisation data in the shipped set');
  });

  it('the saved list is drawn as soon as the script runs, and a failed refresh keeps it', () => {
    const js = read('admin-document-templates.js');
    assert.match(js, /function savedTemplates\(\)/);
    assert.match(js, /if \(document\.getElementById\('template-grid'\) && !allTemplates\.length\)/);
    assert.match(js, /if \(allTemplates\.length\) return;/);
  });
});

describe('pages draw missing data as empty instead of failing', () => {
  const cases = [
    ['admin-inactivity-monitor.js', /counts: \{ pending: 0/],
    ['admin-leave-management.html', /stats: \{ onLeaveToday: 0/],
    ['tvc-dashboard.html', /_state\.users = list\(data\.users\)/],
    ['operational-dashboard.html', /findings: Array\.isArray\(rv\.findings\)/],
    ['admin-analytics-builder.js', /summary: \{ total: 0/],
    ['admin-payroll-documents.html', /const HEADS = \['pf', 'esic', 'pt', 'tds', 'gratuity', 'nps'\]/],
    ['admin-workflow-builder.js', /if \(json\.workflow\) state\.currentWorkflow = json\.workflow;/],
    ['admin-workflow-builder.js', /if \(!state\.currentWorkflow\) newWorkflow\(\);/],
    ['admin-payroll-upload.js', /function copyWithTextBox\(text\)/],
  ];
  for (const [file, re] of cases) it(file + ' ' + re.source.slice(0, 40), () => assert.match(read(file), re));
});
