/**
 * Faults that broke a feature without a visible error, each found by driving the page
 * in a real browser rather than reading it.
 *
 *  - Workflow Builder icons were empty squares: the Content-Security-Policy allowed Font
 *    Awesome's stylesheet from cdnjs but not its font files.
 *  - "Issue Logins & Invites" did nothing since it was added: its inline script had a
 *    string broken across lines, so the whole <script type="module"> failed to parse.
 *  - Bulk onboarding could not save Business Units in production: the API address was
 *    hard-coded to port 3000 (http://app.kylrxai.com:3000), every save failed and was
 *    rolled back.
 *  - Saving the organisation wrote the employee-number counter, which only the server
 *    may write; the save failed in production, and had it succeeded it would have reset
 *    numbering so new employees reused EMP0001...
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('every inline script on every page parses', () => {
  it('no page carries a script the browser would refuse to run', () => {
    const tmp = fs.mkdtempSync(path.join(ROOT, '.inline-'));
    const bad = [];
    try {
      for (const page of fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))) {
        const html = read(page);
        let i = 0;
        for (const m of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
          if (/\bsrc=/.test(m[1]) || !m[2].trim()) continue;
          i++;
          if (/type="module"/.test(m[1])) {
            const file = path.join(tmp, 'm' + i + '.mjs');
            fs.writeFileSync(file, m[2]);
            try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); }
            catch (e) { bad.push(page + ' module #' + i + ': ' + String(e.stderr).split('\n').find(l => /Error/.test(l))); }
          } else {
            try { new vm.Script(m[2]); } catch (e) { bad.push(page + ' script #' + i + ': ' + e.message); }
          }
        }
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    assert.deepEqual(bad, []);
  });
});

describe('icon fonts are allowed to load', () => {
  it('fonts may come from every CDN stylesheets are allowed from', () => {
    const server = read('server.js');
    const dir = (name) => (server.match(new RegExp('"' + name + '":\\s*\\[([^\\]]*)\\]')) || [])[1] || '';
    const styleHosts = [...dir('style-src').matchAll(/"(https:\/\/[^"]+)"/g)].map(m => m[1]).filter(h => /cdnjs|jsdelivr/.test(h));
    for (const host of styleHosts) assert.ok(dir('font-src').includes(host), 'font-src is missing ' + host + ' - icons render as squares');
  });
});

describe('the onboarding saves reach the server', () => {
  it('the Business Unit API is called on the same site in production', () => {
    const src = read('bu-employee-type-rules.js');
    const fn = src.slice(src.indexOf('function getBuRulesApiUrl'), src.indexOf('function getBuRulesApiUrl') + 1500);
    assert.ok(!/`http:\/\/\$\{host\}:3000/.test(fn), 'production requests go to port 3000 again');
    const getUrl = new Function('window', fn.slice(0, fn.indexOf('\n    }\n') + 6) + '; return getBuRulesApiUrl();');
    assert.equal(getUrl({ location: { hostname: 'app.kylrxai.com', port: '', origin: 'https://app.kylrxai.com' } }), 'https://app.kylrxai.com/api/admin/bu-rules');
    assert.equal(getUrl({ API_BASE: 'http://api.test', location: { origin: 'https://x' } }), 'http://api.test/api/admin/bu-rules');
  });

  it('saving the organisation never writes the employee-number counter', () => {
    const src = read('admin-onboarding-upload.js');
    const fn = src.slice(src.indexOf('async function executeOrganizationSetup'), src.indexOf('function setupLogout'));
    const code = fn.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/"counters"/.test(code), 'browsers may not write counters, and resetting it reuses employee numbers');
  });

  it('cost centre and sub-department imports pass the organisation they know', () => {
    const src = read('admin-onboarding-upload.js');
    assert.match(src, /createCostCenter\(cc, orgId\)/);
    assert.match(src, /createSubDepartment\(sub, orgId\)/);
  });
});

describe('the workflow builder reaches its API', () => {
  const server = read('server.js');
  const src = server.slice(server.indexOf('const STATIC_BLOCKED_SECRETS'), server.indexOf("'i');", server.indexOf('const STATIC_BLOCKED_SECRETS')) + 5);
  const blocked = new Function('return ' + src.replace('const STATIC_BLOCKED_SECRETS = ', '').replace(/;$/, ''))();

  it('the secret-file blocklist matches real file extensions only', () => {
    // ".der" with an unescaped dot matched "builder", so GET /api/workflow-builder was a 404
    for (const p of ['/api/workflow-builder', '/api/assignments/order', '/api/reminder', '/api/folder', '/api/admin/provider', '/api/keys-json']) assert.equal(blocked.test(p), false, p + ' is blocked');
    for (const p of ['/serviceAccount.json', '/kylrx-adminsdk-x1.json', '/certs/server.pem', '/x.der', '/a/credentials.json']) assert.equal(blocked.test(p), true, p + ' is served');
  });

  it('API calls made before the sign-in token can be added wait for it', () => {
    const init = read('kylrx-theme-init.js');
    assert.match(init, /window\.__kylrxTenantFetch/);
    assert.match(init, /window\.fetch = waitingFetch/);
    // runs before anything else in <head>, so it is in place before any page script calls fetch
    const html = read('admin-workflow-builder.html');
    assert.ok(html.indexOf('kylrx-theme-init.js') < html.indexOf('admin-workflow-builder.js'));
  });
});

describe('bulk onboarding saves the organisation before the other sheets', () => {
  const src = read('admin-onboarding-upload.js');
  it('a sheet save on an organisation that is not set up saves the Organization sheet first', () => {
    assert.match(src, /function setupSetupOrderGuard\(\)/);
    assert.match(src, /setupSetupOrderGuard\(\);/);
    assert.match(src, /executeOrganizationSetup\(state\.parsedOrgData, "Bulk Spreadsheet Upload", \{ stay: true \}\)/);
  });
  it('saving the organisation does not leave the page while other sheets still wait', () => {
    assert.match(src, /if \(pendingSheetSaves\(\)\.length\)/);
    assert.match(src, /if \(stay\) return orgPayload;/);
  });
});

describe('menus', () => {
  it('the sidebar gets a find box and folding sections on every page', () => {
    const init = read('kylrx-theme-init.js');
    assert.match(init, /function enhanceNav\(\)/);
    assert.match(init, /Find a page/);
    assert.match(read('kylrx-theme.css'), /\.sidebar \.nav-label\.kylrx-nav-hidden/);
  });
  it('the workflow builder keeps four everyday actions in view and the rest under More', () => {
    const html = read('admin-workflow-builder.html');
    const menu = html.slice(html.indexOf('id="wf-more-menu"'), html.indexOf('</div>', html.indexOf('id="wf-more-menu"')));
    for (const id of ['btn-automation-drawer', 'btn-open-questions-top', 'btn-ai-creator', 'btn-new-workflow', 'btn-export']) assert.ok(menu.includes('id="' + id + '"'), id + ' is not in More');
    for (const id of ['btn-save', 'btn-validate', 'btn-test-run', 'btn-activate']) {
      assert.equal((html.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1);
      assert.ok(!menu.includes('id="' + id + '"'), id + ' should stay in view');
    }
  });
});
