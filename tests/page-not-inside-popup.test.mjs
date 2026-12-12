// A pop-up left without its closing tags swallows the rest of the page: the browser puts the
// whole page inside the hidden pop-up and people see a blank screen. This happened on
// employee-appraisal.html (the employee Performance page).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));

test('no page has its main content inside a pop-up', () => {
  const trapped = [];
  for (const f of pages) {
    const doc = new JSDOM(fs.readFileSync(path.join(ROOT, f), 'utf8')).window.document;
    const main = doc.querySelector('.layout, main, .main-content, .app-container');
    if (!main) continue;
    const popup = main.closest('.modal-overlay, .modal, [id*=Modal], [id*=modal]');
    if (popup) trapped.push(`${f} (inside #${popup.id || popup.className})`);
  }
  assert.deepEqual(trapped, []);
});

test('the employee Performance page shows its layout outside the status pop-up', () => {
  const doc = new JSDOM(fs.readFileSync(path.join(ROOT, 'employee-appraisal.html'), 'utf8')).window.document;
  const layout = doc.querySelector('.layout');
  assert.ok(layout, 'layout exists');
  assert.equal(layout.closest('#statusModal'), null);
  assert.equal(layout.parentElement.tagName, 'BODY');
});
