/**
 * lucide.min.js carries only the icons the app uses (tools/build-lucide-subset.js): the full
 * build took ~25ms of script on every page before anything else ran. An icon written in a
 * page but missing from the subset would cost a second download (the full set, loaded as a
 * fallback) - this keeps the subset complete. After adding an icon: node tools/build-lucide-subset.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => { const ctx = { console }; ctx.globalThis = ctx; ctx.self = ctx; vm.runInNewContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx); return ctx.lucide; };
const pascalOf = (name) => name.replace(/(\w)(\w*)(_|-|\s*)/g, (m, c, p) => c.toUpperCase() + p.toLowerCase());

describe('the icon subset', () => {
  const subset = load('lucide.min.js');
  const full = load('assets/vendor/lucide-0.321.0.full.min.js');

  it('is a working Lucide build, much smaller than the full one', () => {
    assert.equal(typeof subset.createIcons, 'function');
    assert.ok(Object.keys(subset.icons).length < Object.keys(full.icons).length / 2);
    assert.ok(fs.statSync(path.join(ROOT, 'lucide.min.js')).size < 120 * 1024);
  });

  it('has every icon named in a page or script', () => {
    const missing = new Set();
    const files = fs.readdirSync(ROOT).filter(f => /\.(html|js)$/.test(f) && f !== 'lucide.min.js');
    for (const d of ['services', 'modules', 'public/js']) if (fs.existsSync(path.join(ROOT, d))) for (const f of fs.readdirSync(path.join(ROOT, d))) if (/\.(html|js)$/.test(f)) files.push(d + '/' + f);
    for (const f of files) {
      for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/data-lucide=\\?["']([a-z0-9-]+)["'\\]/g)) {
        const p = pascalOf(m[1]);
        if (full.icons[p] && !subset.icons[p]) missing.add(m[1] + ' (' + f + ')');
      }
    }
    assert.deepEqual([...missing], [], 'run node tools/build-lucide-subset.js');
  });

  it('draws icons exactly as the full build does', () => {
    for (const name of ['Check', 'X', 'ChevronDown', 'Users']) assert.equal(JSON.stringify(subset.icons[name]), JSON.stringify(full.icons[name]));
  });
});
