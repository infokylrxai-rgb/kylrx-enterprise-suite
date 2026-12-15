'use strict';
/**
 * Google AdSense, on the public landing page only.
 *
 * Ads stay off until ADSENSE_CLIENT is set (e.g. ADSENSE_CLIENT=ca-pub-1234567890123456
 * in the host's environment). When it is set:
 *   - the landing page (/ and /index.html) gets the AdSense tag and account meta tag,
 *     and its Content-Security-Policy is widened to Google's ad domains;
 *   - /ads.txt names the publisher, as AdSense requires.
 * Pages behind sign-in never get ads, and keep the strict policy.
 */

const AD_PAGES = new Set(['/', '/index.html']);

const AD_DOMAINS = {
    'script-src': [
        'https://pagead2.googlesyndication.com', 'https://*.googlesyndication.com',
        'https://*.adtrafficquality.google', 'https://*.googletagservices.com',
        'https://adservice.google.com', 'https://*.doubleclick.net', 'https://www.google.com',
    ],
    'connect-src': [
        'https://*.googlesyndication.com', 'https://*.adtrafficquality.google',
        'https://*.doubleclick.net', 'https://adservice.google.com', 'https://www.google.com',
    ],
    'frame-src': [
        'https://*.googlesyndication.com', 'https://*.doubleclick.net',
        'https://*.adtrafficquality.google', 'https://www.google.com',
    ],
};

/** The publisher id from the environment, or '' when unset or malformed. */
function adsenseClient(env = process.env) {
    const raw = String(env.ADSENSE_CLIENT || '').trim();
    return /^ca-pub-\d{10,20}$/.test(raw) ? raw : '';
}

/** The ads.txt line for a publisher id. */
function adsTxt(client) {
    return `google.com, ${client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`;
}

/** Helmet CSP directives with the ad domains added (input is not changed). */
function withAdDirectives(directives) {
    const out = { ...directives };
    for (const [name, extra] of Object.entries(AD_DOMAINS)) {
        out[name] = [...new Set([...(directives[name] || ["'self'"]), ...extra])];
    }
    return out;
}

/** Add the AdSense tags to a page's <head>, and the ad domains to its <meta> CSP if it has one. */
function injectAds(html, client) {
    const tags =
        `<meta name="google-adsense-account" content="${client}">\n` +
        `  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${client}" crossorigin="anonymous"></script>\n`;
    let out = html.replace(/(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]*)(")/i, (m, open, policy, close) => {
        let p = policy;
        for (const [name, extra] of Object.entries(AD_DOMAINS)) {
            const re = new RegExp(`(^|;)(\\s*${name})([^;]*)`);
            p = re.test(p) ? p.replace(re, (mm, sep, key, vals) => `${sep}${key}${vals} ${extra.join(' ')}`)
                           : `${p.replace(/;?\s*$/, ';')} ${name} 'self' ${extra.join(' ')};`;
        }
        return open + p + close;
    });
    out = out.replace(/<\/head>/i, `  ${tags}</head>`);
    return out;
}

module.exports = { AD_PAGES, AD_DOMAINS, adsenseClient, adsTxt, withAdDirectives, injectAds };
