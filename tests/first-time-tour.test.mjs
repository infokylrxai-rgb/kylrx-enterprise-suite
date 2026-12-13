/**
 * The guided tours: kylrx-tour.js (the engine) and kylrx-tour-steps.js (the words) on each portal's
 * home page and on every page that has its own tour, and /api/tours, which remembers per person
 * which tours they finished or skipped (signing out clears the browser's storage, so the mark has
 * to live on the server).
 */
import vm from 'node:vm';
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

let server;
let baseUrl;
const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '10m' });
const as = (id, orgId = 'org_tour_a', role = 'Employee') =>
    ({ Authorization: `Bearer ${token({ id, role, email: `${id}@example.test`, ...(orgId ? { orgId } : {}) })}` });
const call = async (method, p, headers, body) => {
    const res = await fetch(`${baseUrl}/api${p}`, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};

before(async () => {
    const { default: serverModule } = await import('../server.js');
    await serverModule.dynamicRoutesLoaded;
    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('remembering who finished the walkthrough (/api/tours)', () => {
    it('needs a sign-in and a company', async () => {
        assert.equal((await call('GET', '/tours', {})).status, 401);
        assert.equal((await call('POST', '/tours/employee', {}, { status: 'done' })).status, 401);
        assert.equal((await call('GET', '/tours', as('no-org-user', null))).status, 403);
    });

    it('a new person has seen nothing, so the tour starts', async () => {
        const r = await call('GET', '/tours', as('tour-new-1'));
        assert.equal(r.status, 200);
        assert.deepEqual(r.body.seen, {});
    });

    it('finishing or skipping a portal tour is remembered for that portal only', async () => {
        assert.equal((await call('POST', '/tours/employee', as('tour-p1'), { status: 'done' })).status, 200);
        let seen = (await call('GET', '/tours', as('tour-p1'))).body.seen;
        assert.ok(seen.employee, 'employee tour remembered');
        assert.equal(seen.manager, undefined, 'the manager tour still shows');

        assert.equal((await call('POST', '/tours/manager', as('tour-p1'), { status: 'skipped' })).status, 200);
        seen = (await call('GET', '/tours', as('tour-p1'))).body.seen;
        assert.ok(seen.employee && seen.manager, 'both remembered');
    });

    it('one person finishing does not hide the tour from anyone else', async () => {
        await call('POST', '/tours/admin', as('tour-p2'), { status: 'done' });
        assert.deepEqual((await call('GET', '/tours', as('tour-p3'))).body.seen, {});
    });

    it('a login moved to another company sees the tour again there', async () => {
        await call('POST', '/tours/employee', as('tour-mover', 'org_tour_a'), { status: 'done' });
        assert.ok((await call('GET', '/tours', as('tour-mover', 'org_tour_a'))).body.seen.employee);
        assert.deepEqual((await call('GET', '/tours', as('tour-mover', 'org_tour_b'))).body.seen, {});
    });

    it('page tours are remembered by page name, and page tours can be turned off', async () => {
        assert.equal((await call('POST', '/tours/employee-leave', as('tour-pg'), { status: 'done' })).status, 200);
        assert.equal((await call('POST', '/tours/page-tours', as('tour-pg'), { status: 'skipped' })).status, 200);
        const seen = (await call('GET', '/tours', as('tour-pg'))).body.seen;
        assert.ok(seen['employee-leave'] && seen['page-tours']);
        assert.equal(seen.employee, undefined, 'the home tour is separate');
    });

    it('refuses odd tour ids and statuses', async () => {
        for (const bad of ['__proto__', 'Employee-Leave', 'a', 'x'.repeat(65), 'leave.html', '-leave']) {
            assert.equal((await call('POST', '/tours/' + encodeURIComponent(bad), as('tour-p4'), { status: 'done' })).status, 400, bad);
        }
        assert.equal((await call('POST', '/tours/employee', as('tour-p4'), { status: 'deleted' })).status, 400);
        assert.equal((await call('POST', '/tours/constructor', as('tour-p4'), { status: 'done' })).status, 200, 'an ordinary own key');
        assert.ok((await call('GET', '/tours', as('tour-p4'))).body.seen.constructor);
    });

    it('one person\u2019s record is capped, so it cannot grow without end', async () => {
        const who = as('tour-cap');
        for (let i = 0; i < 300; i++) assert.equal((await call('POST', '/tours/t-' + i, who, { status: 'done' })).status, 200);
        assert.equal((await call('POST', '/tours/t-new', who, { status: 'done' })).status, 400);
        assert.equal((await call('POST', '/tours/t-5', who, { status: 'skipped' })).status, 200, 'updating one already there still works');
    });

    it('the account id comes from the verified token, not the request', async () => {
        await call('POST', '/tours/employee', as('tour-p5'), { status: 'done', uid: 'someone-else', orgId: 'org_x' });
        assert.deepEqual((await call('GET', '/tours', as('someone-else'))).body.seen, {});
    });

    it('tours are on for a new person, and each person can switch them off and on', async () => {
        assert.equal((await call('GET', '/tours', as('tour-sw'))).body.enabled, true);
        const off = await call('POST', '/tours/settings', as('tour-sw'), { enabled: false });
        assert.equal(off.status, 200);
        assert.equal((await call('GET', '/tours', as('tour-sw'))).body.enabled, false);
        assert.equal((await call('GET', '/tours', as('tour-sw-other'))).body.enabled, true, 'only that person');
        // finishing a tour while off keeps the switch off
        await call('POST', '/tours/employee', as('tour-sw'), { status: 'done' });
        assert.equal((await call('GET', '/tours', as('tour-sw'))).body.enabled, false);
        assert.equal((await call('POST', '/tours/settings', as('tour-sw'), { enabled: true })).status, 200);
        const back = (await call('GET', '/tours', as('tour-sw'))).body;
        assert.equal(back.enabled, true);
        assert.ok(back.seen.employee, 'switching does not forget finished tours');
    });

    it('the switch takes only true or false, and "settings" is never taken for a tour id', async () => {
        for (const bad of ['no', 0, null, 'false']) {
            assert.equal((await call('POST', '/tours/settings', as('tour-sw2'), { enabled: bad })).status, 400, String(bad));
        }
        assert.equal((await call('POST', '/tours/settings', as('tour-sw2'), { status: 'done' })).status, 400);
        assert.equal((await call('GET', '/tours', as('tour-sw2'))).body.seen.settings, undefined);
    });

    it('"Show all tours again" forgets finished tours but keeps the switch', async () => {
        await call('POST', '/tours/employee-leave', as('tour-again'), { status: 'done' });
        await call('POST', '/tours/settings', as('tour-again'), { enabled: false });
        assert.equal((await call('POST', '/tours/reset', as('tour-again'), {})).status, 200);
        const r = (await call('GET', '/tours', as('tour-again'))).body;
        assert.deepEqual(r.seen, {});
        assert.equal(r.enabled, false);
        assert.equal((await call('POST', '/tours/reset', {}, {})).status, 401);
    });

    it('a switch set in one company does not follow a login moved to another', async () => {
        await call('POST', '/tours/settings', as('tour-sw-mover', 'org_tour_a'), { enabled: false });
        assert.equal((await call('GET', '/tours', as('tour-sw-mover', 'org_tour_b'))).body.enabled, true);
    });
});

describe('the walkthrough on the portal home pages', () => {
    const HOMES = {
        'employee-dashboard.html': 'employee',
        'manager-dashboard.html': 'manager',
        'hrms-dashboard.html': 'hr',
        'admin-dashboard.html': 'admin'
    };
    const tour = read('kylrx-tour.js');
    const steps = read('kylrx-tour-steps.js');
    const homeBlock = (portal) => {
        const a = steps.indexOf(`    ${portal}: [`);
        return steps.slice(a, steps.indexOf('\n    ]', a));
    };

    it('server.js serves /api/tours', () => {
        assert.match(read('server.js'), /app\.use\("\/api\/tours", toursRoutes\)/);
    });

    for (const [page, portal] of Object.entries(HOMES)) {
        it(`${page} loads the tour (after the Change password link, which it points at)`, () => {
            const html = read(page);
            const link = html.indexOf('kylrx-account-link.js');
            const st = html.indexOf('<script src="kylrx-tour-steps.js" defer></script>');
            const t = html.indexOf('<script src="kylrx-tour.js" defer></script>');
            assert.ok(st > 0 && t > st, 'steps, then the tour');
            assert.ok(link > 0 && link < t, 'account link script first');
            assert.ok(tour.includes(`'${page}': '${portal}'`), 'page mapped to its portal');
        });

        it(`every menu page the ${portal} tour points at is in ${page}'s menu`, () => {
            const html = read(page);
            const block = homeBlock(portal);
            const hrefs = [...block.matchAll(/menu\('([^']+)'\)/g)].map((m) => m[1]);
            assert.ok(hrefs.length >= 5, `${portal} tour points at menu pages`);
            for (const h of hrefs) assert.ok(html.includes(`href="${h}"`), `${page} has a link to ${h}`);
        });
    }

    it('saves finished / skipped on the server, never only in the browser', () => {
        assert.match(tour, /fetch\('\/api\/tours\/' \+ \(key \|\| KEY\)/);
        assert.match(tour, /fetch\('\/api\/tours', \{ headers \}\)/);
        assert.doesNotMatch(tour, /localStorage\.setItem/);
    });

    it('does not start by itself when the server cannot be asked', () => {
        assert.match(tour, /if \(!headers\) return null;/);
        assert.match(tour, /if \(!res\.ok\) return null;/);
        assert.match(tour, /const alreadySeen = \(st\) => !st \|\|/);
    });

    it('waits for the employee welcome document to close first', () => {
        assert.match(tour, /getElementById\('onboardingModal'\)/);
    });

    it('every tour can be switched off from its first card, and then no tour or Tour button shows', () => {
        assert.match(tour, /'Turn off all tours'/);
        assert.match(tour, /fetch\('\/api\/tours\/settings'/);
        assert.match(tour, /JSON\.stringify\(\{ enabled: false \}\)/);
        assert.match(tour, /if \(st && !st\.enabled\) \{/);
        // the Tour button is added only after the switch has been checked
        assert.ok(tour.indexOf('if (st && !st.enabled)') < tour.indexOf('    addLauncher();\n    if (forced)'));
        assert.match(tour, /st\.seen\[KEY\] \|\| \(!PORTAL && st\.seen\[PAGES_OFF\]\)/);
    });

    it('builds its text without innerHTML, and is a labelled dialog with Skip and keyboard support', () => {
        assert.doesNotMatch(tour, /innerHTML|insertAdjacentHTML|document\.write/);
        assert.doesNotMatch(steps, /innerHTML|insertAdjacentHTML|document\.write/);
        assert.match(tour, /setAttribute\('role', 'dialog'\)/);
        assert.match(tour, /aria-labelledby', 'ktour-title'/);
        assert.match(tour, /'Skip tour'/);
        assert.match(tour, /e\.key === 'Escape'/);
        assert.match(tour, /prefers-reduced-motion/);
    });

    it('every portal ends with a first-steps list and tells people to change their password', () => {
        for (const portal of Object.values(HOMES)) {
            const block = homeBlock(portal);
            assert.match(block, /done: true/, portal);
            assert.match(block, /\['Change your password', 'account-password\.html'\]/, portal);
        }
    });
});

describe('a short tour on every other page', () => {
    // Run the steps file as the browser would, to get the real list of tours
    const ctx = { window: {} };
    vm.runInNewContext(read('kylrx-tour-steps.js'), ctx);
    const { PAGES } = ctx.window.KYLRX_TOURS;
    // Made on every page by the shared theme script (kylrx-theme-init.js), not written in the HTML
    const RUNTIME_IDS = new Set(['kylrxMain', 'kylrxNavFind']);
    it('the shared theme script makes the ids the tours rely on', () => {
        const theme = read('kylrx-theme-init.js');
        for (const id of RUNTIME_IDS) assert.ok(theme.includes(id), id);
    });

    it('the employee pages each have a tour', () => {
        for (const p of ['employee-notifications', 'employee-message', 'employee-leave', 'employee-attendance-log',
            'employee-appraisal', 'employee-docs', 'employee-assets', 'employee-policy', 'employee-privacy', 'account-password']) {
            assert.ok(PAGES[p + '.html'] && PAGES[p + '.html'].length, p);
        }
    });

    for (const [page, list] of Object.entries(PAGES)) {
        it(`${page}: loads the tour, and every #id it points at exists on the page`, () => {
            const html = read(page);
            const st = html.indexOf('<script src="kylrx-tour-steps.js" defer></script>');
            const t = html.indexOf('<script src="kylrx-tour.js" defer></script>');
            assert.ok(st > 0 && t > st, 'steps file, then the tour');
            assert.ok(list.some((s) => !s.optional), 'at least one step always shows');
            for (const step of list) {
                assert.ok(step.title && step.body && step.body.length, 'every step has words');
                for (const sel of step.sel || []) {
                    for (const [, id] of sel.matchAll(/#([A-Za-z][\w-]*)/g)) {
                        if (RUNTIME_IDS.has(id)) continue;
                        assert.ok(new RegExp(`id=["']${id}["']`).test(html), `${page} has #${id} (step "${step.title}")`);
                    }
                }
            }
        });
    }

    it('the manager, HR and admin pages each have a tour', () => {
        const want = ['manager-notification', 'manager-message', 'manager-workforce', 'manager-attendance', 'manager-calendar',
            'manager-performance', 'manager-assets', 'manager-documents', 'manager-policy', 'manager-security', 'manager-console',
            'manager-analysis', 'hrms-calendar', 'hrms-message', 'hrms-notification', 'hrms-settings', 'hrms-workflow-builder',
            'statutory-compliance', 'admin-central-dashboard', 'admin-notification-center', 'admin-master-report',
            'admin-company-setup', 'admin-onboarding-upload', 'admin-role-management', 'admin-payroll-upload',
            'admin-payroll-documents', 'admin-bank-approvals', 'admin-payout-account', 'bulk-trigger-dashboard', 'admin-settings'];
        for (const p of want) assert.ok(PAGES[p + '.html'] && PAGES[p + '.html'].length, p);
        assert.ok(Object.keys(PAGES).length >= 69, 'every page has one: ' + Object.keys(PAGES).length);
    });

    it('the employee tour no longer sends people to Pay & Bank (an admin simulation page today)', () => {
        const ctxHome = ctx.window.KYLRX_TOURS.HOME.employee;
        assert.ok(!JSON.stringify(ctxHome).includes('payroll-account-views.html'));
    });
});

describe('the tours switch in Settings', () => {
    const comp = read('kylrx-tour-settings.js');
    for (const page of ['admin-settings.html', 'hrms-settings.html', 'manager-security.html', 'account-password.html']) {
        it(`${page} shows the switch, after the tour scripts`, () => {
            const html = read(page);
            assert.match(html, /<div data-kylrx-tour-settings><\/div>/);
            const t = html.indexOf('<script src="kylrx-tour.js" defer></script>');
            const c = html.indexOf('<script src="kylrx-tour-settings.js" defer></script>');
            assert.ok(t > 0 && c > t, 'tour first, then the switch');
        });
    }

    it('is a labelled on/off switch with "Show all tours again", saved on the server', () => {
        assert.match(comp, /setAttribute\('role', 'switch'\)/);
        assert.match(comp, /setAttribute\('aria-checked'/);
        assert.match(comp, /'Show guided tours'/);
        assert.match(comp, /'Show all tours again'/);
        assert.match(comp, /api\('\/api\/tours\/settings', \{ enabled: on \}\)/);
        assert.match(comp, /api\('\/api\/tours\/reset'/);
        assert.match(comp, /KylrxTour\.setEnabled\(on\)/);
        assert.match(comp, /aria-live', 'polite'/);
        assert.doesNotMatch(comp, /innerHTML|insertAdjacentHTML|document\.write|localStorage\.setItem/);
    });
});

describe('the employee work log shows only real entries', () => {
    const html = read('employee-appraisal.html');
    it('a new employee sees an empty log, not sample deliverables', () => {
        assert.doesNotMatch(html, /DEFAULT_SEED_DELIVERABLES|Implement OAuth2|Cashfree Payouts Banking Integration/);
        assert.match(html, /No work logged yet\. Click Log Deliverable \/ Add Task to add the first one\./);
    });
    it('a deliverable that was not saved is not reported as added', () => {
        assert.match(html, /showStatusModal\('Not saved', 'Your deliverable was not saved\. Check your connection and try again\.', 'error'\);\s*return;/);
        assert.doesNotMatch(html, /PMS task save fallback/);
    });
    it('a failed load says so instead of "Deliverables updated."', () => {
        assert.doesNotMatch(html, />Deliverables updated\.</);
        assert.match(html, /Your work log could not be loaded\. Refresh the page to try again\./);
    });
});
