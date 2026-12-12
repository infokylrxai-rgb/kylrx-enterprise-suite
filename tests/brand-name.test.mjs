/**
 * The product is Kylrx AI. The old name "HRFlow" must not show up anywhere
 * people can see it: page titles, pop-ups, messages, emails or download names.
 * (netlify_site/ is an old copy that is not served.)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'netlify_site', 'tests', '.git', 'coverage']);

function appFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...appFiles(full));
        else if (/\.(html|js|css)$/.test(entry.name)) out.push(full);
    }
    return out;
}

describe('Brand name', () => {
    it('no app page, script or style says HRFlow', () => {
        const offenders = appFiles(ROOT).filter(f => /HRFlow/.test(fs.readFileSync(f, 'utf8')));
        assert.deepEqual(offenders.map(f => path.relative(ROOT, f)), []);
    });

    it('the employee welcome pop-up says Kylrx AI', () => {
        const src = fs.readFileSync(path.join(ROOT, 'employee-dashboard.html'), 'utf8');
        assert.match(src, /Welcome to Kylrx AI/);
    });
});
