import { describe, it, before, after } from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { adsenseClient, adsTxt, withAdDirectives, injectAds, AD_PAGES } = require('../services/adsense.js');

const ID = 'ca-pub-1234567890123456';

describe('AdSense on the public landing page', () => {
    it('stays off unless a well-formed publisher id is set', () => {
        assert.equal(adsenseClient({}), '');
        assert.equal(adsenseClient({ ADSENSE_CLIENT: '' }), '');
        assert.equal(adsenseClient({ ADSENSE_CLIENT: 'pub-1234567890123456' }), '');
        assert.equal(adsenseClient({ ADSENSE_CLIENT: 'ca-pub-12"><script>' }), '');
        assert.equal(adsenseClient({ ADSENSE_CLIENT: ` ${ID} ` }), ID);
    });

    it('writes the ads.txt line Google expects', () => {
        assert.equal(adsTxt(ID), 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
    });

    it('widens the policy for ad pages without changing the base policy', () => {
        const base = { 'script-src': ["'self'"], 'img-src': ["'self'", 'https:'] };
        const ads = withAdDirectives(base);
        assert.deepEqual(base['script-src'], ["'self'"]);
        assert.ok(ads['script-src'].includes('https://pagead2.googlesyndication.com'));
        assert.ok(ads['frame-src'].includes('https://*.doubleclick.net'));
        assert.ok(ads['connect-src'].includes("'self'"));
    });

    it('only the landing page carries ads', () => {
        assert.deepEqual([...AD_PAGES].sort(), ['/', '/index.html']);
    });

    it('adds the tag and the ad domains to the real landing page', () => {
        const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
        assert.ok(!html.includes('googlesyndication'), 'the page on disk has no ads');
        const out = injectAds(html, ID);
        assert.ok(out.includes(`adsbygoogle.js?client=${ID}`));
        assert.ok(out.includes(`<meta name="google-adsense-account" content="${ID}">`));
        const csp = out.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)[1];
        const dir = name => (csp.split(';').find(d => d.trim().startsWith(name + ' ')) || '');
        assert.match(dir('script-src'), /pagead2\.googlesyndication\.com/);
        assert.match(dir('frame-src'), /doubleclick\.net/);
        assert.match(dir('connect-src'), /googlesyndication\.com/);
        assert.ok(out.indexOf('adsbygoogle.js') < out.indexOf('</head>'));
    });

    it('the server wires it up', () => {
        const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
        assert.match(server, /require\('\.\/services\/adsense'\)/);
        assert.match(server, /app\.get\('\/ads\.txt'/);
    });
});

describe('AdSense through the real server', () => {
    let server, baseUrl;
    const saved = process.env.ADSENSE_CLIENT;
    before(async () => {
        process.env.FIREBASE_SERVICE_ACCOUNT = '';
        process.env.FIREBASE_SERVICE_ACCOUNT_PATH = '';
        process.env.GOOGLE_APPLICATION_CREDENTIALS = '';
        const { default: serverModule } = await import('../server.js');
        assert.equal(require('firebase-admin').apps.length, 0, 'a real Firebase app is initialised');
        await serverModule.dynamicRoutesLoaded;
        server = http.createServer(serverModule.app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });
    after(async () => {
        if (saved === undefined) delete process.env.ADSENSE_CLIENT; else process.env.ADSENSE_CLIENT = saved;
        server?.closeAllConnections?.();
        if (server) await new Promise(resolve => server.close(resolve));
    });
    const get = p => fetch(baseUrl + p, { headers: { Accept: 'text/html' } });

    it('with no publisher id: no ads, no ads.txt, strict policy', async () => {
        delete process.env.ADSENSE_CLIENT;
        const home = await get('/');
        assert.equal(home.status, 200);
        assert.ok(!(await home.text()).includes('adsbygoogle'));
        assert.ok(!home.headers.get('content-security-policy').includes('googlesyndication'));
        assert.equal((await get('/ads.txt')).status, 404);
    });

    it('with a publisher id: ads on the landing page only', async () => {
        process.env.ADSENSE_CLIENT = ID;
        for (const p of ['/', '/index.html']) {
            const res = await get(p);
            assert.equal(res.status, 200, p);
            assert.ok((await res.text()).includes(`adsbygoogle.js?client=${ID}`), p);
            assert.match(res.headers.get('content-security-policy'), /script-src[^;]*pagead2\.googlesyndication\.com/, p);
        }
        const txt = await get('/ads.txt');
        assert.equal(txt.status, 200);
        assert.equal(await txt.text(), adsTxt(ID));
        const inside = await get('/login.html');
        assert.ok(!(await inside.text()).includes('adsbygoogle'));
        assert.ok(!inside.headers.get('content-security-policy').includes('googlesyndication'));
    });
});
