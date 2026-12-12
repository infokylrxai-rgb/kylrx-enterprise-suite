/**
 * Every user can change their own password: account-password.html, reached from a
 * "Change password" link that kylrx-account-link.js puts next to the logout button on every
 * signed-in page (admin, HRMS, manager and employee portals).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const linkScript = read('kylrx-account-link.js');

/** The page's markup with only the link script run (none of the page's own scripts) */
async function withLink(page) {
    const html = read(page).replace(/<script\b[\s\S]*?<\/script>/gi, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: `https://app.kylrxai.com/${page}` });
    dom.window.eval(linkScript);
    if (dom.window.document.readyState === 'loading') {
        await new Promise((resolve) => dom.window.document.addEventListener('DOMContentLoaded', resolve));
    }
    return dom.window.document;
}

describe('the Change password link', () => {
    for (const page of ['admin-dashboard.html', 'manager-dashboard.html', 'hrms-dashboard.html', 'employee-dashboard.html', 'admin-settings.html']) {
        it(`appears next to the logout button on ${page}`, async () => {
            const doc = await withLink(page);
            const links = doc.querySelectorAll('[data-kylrx-change-password]');
            assert.equal(links.length, 1);
            const link = links[0];
            assert.equal(link.getAttribute('href'), 'account-password.html');
            assert.ok(link.textContent.includes('Change password') || link.getAttribute('aria-label') === 'Change password');
            assert.equal(link.getAttribute('onclick'), null, 'the logout action is not copied');
            assert.ok(!link.id, 'no duplicate id');
        });
    }

    it('is a sidebar row where logout is a sidebar row', async () => {
        const link = (await withLink('admin-dashboard.html')).querySelector('[data-kylrx-change-password]');
        assert.ok(link.classList.contains('nav-link'));
        assert.ok(link.parentElement.classList.contains('nav-item'));
    });

    it('is on every page that has a logout button', () => {
        const pages = fs.readdirSync(fileURLToPath(new URL('../', import.meta.url))).filter(f => f.endsWith('.html'));
        const missing = pages.filter(f => {
            const s = read(f);
            return /id="logoutBtn"|btn-logout-mini|onclick="(handleLogout|logout)\(/.test(s) && !s.includes('src="kylrx-account-link.js"');
        });
        assert.deepEqual(missing, []);
    });
});

describe('the Change password page', () => {
    const html = read('account-password.html');
    const script = html.slice(html.indexOf('<script type="module">'));

    it('checks the current password with Firebase before changing it', () => {
        const reauth = script.indexOf('await reauthenticateWithCredential(');
        const update = script.indexOf('await updatePassword(');
        assert.ok(reauth > 0 && update > reauth);
        assert.match(script, /EmailAuthProvider\.credential\(user\.email, current\)/);
    });

    it('asks for 8+ characters with a letter and a number, typed twice, different from the current one', () => {
        assert.match(script, /pw\.length < 8/);
        assert.match(script, /\[A-Za-z\]/);
        assert.match(script, /\[0-9\]/);
        assert.match(script, /next !== again/);
        assert.match(script, /next === current/);
    });

    it('lets someone who only signs in with Google set a password after confirming with Google', () => {
        assert.match(script, /reauthenticateWithPopup\(user, new GoogleAuthProvider\(\)\)/);
        assert.match(script, /linkWithCredential\(/);
    });

    it('never sends the password to our server, never stores it, and writes text safely', () => {
        assert.doesNotMatch(script, /fetch\(/);
        assert.doesNotMatch(script, /localStorage\.setItem\([^)]*(current|next)/);
        assert.doesNotMatch(script, /innerHTML/);
        assert.match(html, /autocomplete="current-password"/);
        assert.match(html, /autocomplete="new-password"/);
    });
});
