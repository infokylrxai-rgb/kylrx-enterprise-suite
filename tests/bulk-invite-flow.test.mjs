/**
 * Bulk Triggering hub, "Invite Employees": made easy for admins and safe for people who
 * already use the app.
 *  - an invite gives a new password, so anyone who has already signed in is left out unless
 *    the admin ticks "also re-invite", and the server enforces it (not only the page);
 *  - the page hides the subject, message and AI writing tools for invites (the welcome email
 *    is fixed) and shows how invites work instead;
 *  - the welcome email says Kylrx AI, not HRFlow.
 */
import './helpers/isolate-firebase.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const ORG = 'org_invite_flow';

let server, baseUrl, db, bulkRoutes;
const hr = () => ({ Authorization: `Bearer ${jwt.sign({ id: 'hr_1', role: 'HRMS', email: 'hr@invite.test', orgId: ORG }, process.env.JWT_SECRET, { expiresIn: '10m' })}` });
const call = async (path, body) => {
    const res = await fetch(`${baseUrl}/api/bulk-trigger${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hr() }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};

// Firebase Authentication as the sign-in check sees it
let authUsers;
let authFails = false;
const fakeAuth = () => ({
    async getUsers(ids) {
        if (authFails) throw new Error('auth down');
        return { users: ids.map(({ uid }) => authUsers[uid]).filter(Boolean) };
    }
});

const people = [
    { id: 'u_new', name: 'Asha New', email: 'asha@invite.test' },
    { id: 'u_active', name: 'Ravi Active', email: 'ravi@invite.test' },
    { id: 'EMP0003', name: 'Meera ById', email: 'meera@invite.test' }
];

before(async () => {
    const { default: serverModule } = await import('../server.js');
    await serverModule.dynamicRoutesLoaded;
    ({ db } = require('../config/firebase'));
    bulkRoutes = require('../routes/bulk-trigger');
    bulkRoutes._setAuthForTests(fakeAuth);
    await db.collection('users').doc('u_new').set({ orgId: ORG, name: 'Asha New', email: 'asha@invite.test' });
    await db.collection('users').doc('u_active').set({ orgId: ORG, name: 'Ravi Active', email: 'ravi@invite.test' });
    await db.collection('users').doc('u_meera').set({ orgId: ORG, name: 'Meera ById', email: 'meera@invite.test', employeeId: 'EMP0003' });
    authUsers = {
        u_new: { uid: 'u_new', metadata: { lastSignInTime: null } },
        u_active: { uid: 'u_active', metadata: { lastSignInTime: 'Wed, 09 Dec 2026 10:00:00 GMT' } },
        u_meera: { uid: 'u_meera', metadata: { lastSignInTime: 'Tue, 08 Dec 2026 10:00:00 GMT' } }
    };
    server = http.createServer(serverModule.app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    bulkRoutes?._setAuthForTests(() => null);
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
});

describe('people who have already signed in', () => {
    it('are left out of an invite by default', async () => {
        const recipients = [people[0], people[1], { ...people[2], id: 'u_meera' }];
        const { status, body } = await call('/validate', { action: 'INVITE_EMPLOYEES', recipients, payload: {} });
        assert.equal(status, 200, JSON.stringify(body));
        assert.equal(body.data.validCount, 1);
        assert.deepEqual(body.data.validItems.map(i => i.itemId), ['u_new']);
        const skipped = body.data.invalidItems.map(i => [i.itemId, i.errorReason]);
        assert.deepEqual(skipped.map(([id]) => id).sort(), ['u_active', 'u_meera']);
        assert.ok(skipped.every(([, why]) => /Already signed in/.test(why)));
    });

    it('are included, and counted, only when the admin ticks "also re-invite"', async () => {
        const { body } = await call('/validate', { action: 'INVITE_EMPLOYEES', recipients: people.slice(0, 2), payload: { reinviteSignedIn: true } });
        assert.equal(body.data.validCount, 2);
        assert.equal(body.data.signedInCount, 1);
    });

    it('the server enforces it: sending to only signed-in people is refused without the tick', async () => {
        const { status, body } = await call('/execute', { action: 'INVITE_EMPLOYEES', recipients: [people[1]], payload: {} });
        assert.equal(status, 400);
        assert.match(body.error, /failed validation/);
    });

    it('if the sign-in check cannot run, nothing is sent', async () => {
        authFails = true;
        try {
            const { status, body } = await call('/execute', { action: 'INVITE_EMPLOYEES', recipients: people.slice(0, 2), payload: {} });
            assert.equal(status, 503);
            assert.match(body.error, /no invites were sent/);
        } finally {
            authFails = false;
        }
    });

    it('other actions are not affected', async () => {
        const { body } = await call('/validate', { action: 'MESSAGE', recipients: people.slice(0, 2), payload: {} });
        assert.equal(body.data.validCount, 2);
    });
});

describe('the engine on its own', () => {
    const engine = require('../services/bulk-trigger-engine');
    const actor = { id: 'a', role: 'hr_admin' };
    it('skips signed-in invitees unless asked, and with no sign-in information skips nobody', () => {
        const recipients = [{ id: 'x', email: 'x@a.test' }, { id: 'y', email: 'y@a.test' }];
        const signedInIds = new Set(['y']);
        assert.equal(engine.validateSelection({ action: 'INVITE_EMPLOYEES', recipients, actor, signedInIds }).validCount, 1);
        assert.equal(engine.validateSelection({ action: 'INVITE_EMPLOYEES', recipients, actor, signedInIds, payload: { reinviteSignedIn: true } }).validCount, 2);
        assert.equal(engine.validateSelection({ action: 'INVITE_EMPLOYEES', recipients, actor }).validCount, 2);
    });
});

describe('the page', () => {
    const html = read('bulk-trigger-dashboard.html');
    const js = read('bulk-trigger-controller.js');

    it('explains how invites work and offers the re-invite choice, unticked', () => {
        assert.match(html, /id="inviteHelp"/);
        assert.match(html, /How invites work/);
        assert.match(html, /href="admin-onboarding-upload\.html"/);
        assert.match(html, /<input type="checkbox" id="reinviteSignedIn"[^>]*>/);
        assert.doesNotMatch(html, /id="reinviteSignedIn"[^>]*checked/);
    });

    it('wraps the subject, message and AI writing tools so invites can hide them', () => {
        const start = html.indexOf('<div id="messageFields">');
        const end = html.indexOf('id="btnStartBulkTrigger"');
        assert.ok(start > 0 && end > start);
        const inside = html.slice(start, end);
        for (const id of ['aiComposeIntent', 'triggerSubjectInput', 'triggerMessageInput', 'btnAiReview']) {
            assert.ok(inside.includes(`id="${id}"`), `${id} is inside messageFields`);
        }
    });

    it('switches the form by action, sends the re-invite choice, and confirms before sending invites', () => {
        assert.match(js, /function applyActionMode\(\)/);
        assert.match(js, /fields\.style\.display = invite \? 'none' : ''/);
        assert.match(js, /reinviteSignedIn: reinviteSignedIn\(\)/);
        assert.match(js, /Their current password will stop working/);
        assert.match(js, /applyActionMode\(\);\s*validateSelection\(\);/);
    });
});

describe('the welcome email', () => {
    it('says Kylrx AI, not HRFlow', () => {
        for (const file of ['services/login-invite.js', 'controllers/adminController.js', 'utils/email.js', 'routes/email.js']) {
            const src = read(file);
            assert.doesNotMatch(src, /HRFlow/, `${file} still says HRFlow`);
        }
        assert.match(read('services/login-invite.js'), /Welcome to Kylrx AI - Your/);
    });
});
