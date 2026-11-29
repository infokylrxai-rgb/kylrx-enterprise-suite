/**
 * System themes, icon drawing and popups - faults found by pressing through the app.
 *
 *  - The Customization panel's two themes wrote light colours into --card on every load, so in
 *    the dark theme the dashboard's cards were light grey under light text (1.4:1).
 *  - Icons were redrawn all the time: Lucide's SVGs keep data-lucide, so each createIcons()
 *    redrew every icon and the watcher in kylrx-icons.js re-triggered itself (~45 redraws a
 *    second on an idle page; New Personnel took ~0.8s to open).
 *  - Custom Apps showed its popup without the class that makes it visible: an invisible
 *    full-screen layer that swallowed every click on the page.
 *  - Popups without Escape, and spec references ("PRD §14") in labels people read.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const css = read('kylrx-theme.css');
const init = read('kylrx-theme-init.js');

// --- colour maths (WCAG 2.x) ---
const parse = (c) => {
  c = c.trim();
  if (c.startsWith('#')) return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16), 1];
  const m = c.match(/[\d.]+/g).map(Number);
  return [m[0], m[1], m[2], m[3] ?? 1];
};
const over = (top, base) => { const t = parse(top), b = parse(base); return [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3])); };
const lum = (rgb) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

function palettes() {
  const out = {};
  for (const m of css.matchAll(/\[data-theme="(dark|light)"\]\[data-palette="([a-z-]+)"\]\s*\{([^}]*)\}/g)) {
    const tokens = {};
    for (const t of m[3].matchAll(/--k-([a-z0-9-]+):\s*([^;]+);/g)) tokens[t[1]] = t[2].trim();
    out[m[2]] = { mode: m[1], tokens };
  }
  return out;
}
function themeList() {
  const block = init.slice(init.indexOf('var THEMES = ['), init.indexOf('];', init.indexOf('var THEMES = [')) + 2);
  return vm.runInNewContext(block.replace('var THEMES = ', '(') .replace(/;$/, ')'));
}

describe('system themes', () => {
  const P = palettes();
  const themes = themeList();

  it('every theme in the picker has its colours, and every palette is offered', () => {
    for (const t of themes) {
      if (t.id === 'midnight' || t.id === 'white') continue;   // the plain dark and light themes
      assert.ok(P[t.id], `no [data-palette="${t.id}"] in kylrx-theme.css`);
      assert.equal(P[t.id].mode, t.mode, `${t.id} is a ${t.mode} theme but its colours are for ${P[t.id].mode}`);
    }
    for (const id of Object.keys(P)) assert.ok(themes.some(t => t.id === id), `palette ${id} is not in the picker`);
    assert.ok(themes.length >= 8, 'at least eight system themes');
  });

  it('every palette defines the same tokens', () => {
    const need = ['bg', 'sidebar', 'surface', 'elevated', 'subtle', 'border', 'border-strong', 'text', 'text-2', 'muted', 'accent', 'accent-text', 'accent-soft', 'accent-border', 'on-accent'];
    for (const [id, p] of Object.entries(P)) for (const k of need) assert.ok(p.tokens[k], `${id} has no --k-${k}`);
  });

  it('every palette is readable (WCAG AA), translucent surfaces as seen over the background', () => {
    const fails = [];
    for (const [id, { tokens: t }] of Object.entries(P)) {
      const hex = (rgb) => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
      const bg = t.bg, S = hex(over(t.surface, bg)), E = hex(over(t.elevated, bg)), U = hex(over(t.subtle, bg));
      const pairs = [
        ['text', t.text, bg, 4.5], ['text', t.text, S, 4.5], ['text', t.text, E, 4.5], ['text-2', t['text-2'], S, 4.5],
        ['muted', t.muted, S, 4.5], ['muted', t.muted, bg, 4.5], ['muted', t.muted, U, 4.5], ['muted', t.muted, E, 4.5],
        ['accent-text', t['accent-text'], S, 4.5], ['accent-text', t['accent-text'], bg, 4.5], ['accent-text', t['accent-text'], t['accent-soft'], 4.5],
        ['on-accent', t['on-accent'], t.accent, 4.5], ['border-strong', t['border-strong'], S, 3],
      ];
      for (const [k, f, b, need] of pairs) { const r = ratio(parse(f), parse(b)); if (r < need) fails.push(`${id}: ${k} ${r.toFixed(2)} < ${need}`); }
    }
    assert.deepEqual(fails, []);
  });

  it('the dashboard no longer paints light colours over the theme', () => {
    const app = read('admin-app.js');
    assert.ok(!/setProperty\('--card'/.test(app), 'setTheme writes --card again');
    assert.ok(!/setTheme\(state\.config\.theme/.test(app), 'the dashboard forces its saved theme on load again');
    assert.match(read('admin-dashboard.html'), /class="kylrx-theme-picker"/);
  });

  it('pages offering a theme choice use the shared picker', () => {
    for (const f of ['employee-message.html', 'employee-notifications.html', 'employee-policy.html']) {
      const html = read(f);
      assert.match(html, /class="kylrx-theme-picker"/, f);
      assert.ok(!/rgba\(255,\s*255,\s*255,\s*0\.72\)/.test(html), f + ' paints light glass over the theme again');
    }
  });
});

describe('icons are drawn once', () => {
  it('createIcons sets already-drawn icons aside', () => {
    assert.match(init, /data-kx-drawn/);
    assert.match(init, /lucide\.createIcons = once/);
  });
  it('the icon watcher does not count drawn icons as new', () => {
    assert.match(read('kylrx-icons.js'), /\[data-lucide\]:not\(\[data-kx-drawn\]\)/);
  });
});

describe('popups', () => {
  it('Custom Apps shows its popup with the class that makes it visible', () => {
    const src = read('custom-apps.js');
    const open = src.slice(src.indexOf('window.openAppRegistryModal'), src.indexOf('window.closeAppRegistryModal'));
    assert.match(open, /classList\.add\('active'\)/, 'an invisible full-screen layer again');
  });
  it('Policy Center shows its Firebase details with the class that makes them visible', () => {
    const html = read('admin-policy-center.html');
    const fn = html.slice(html.indexOf('window.toggleFirebaseDetailsModal'), html.indexOf('window.testFirebaseSync'));
    assert.match(fn, /classList\.toggle\('active'/);
  });
  it('an overlay shown without .active is made visible rather than left as an invisible layer', () => {
    assert.match(init, /contains\('modal-overlay'\)/);
    assert.match(init, /attributeOldValue: true/);
  });
  it('Escape and X close popups on every page', () => {
    assert.match(init, /e\.key !== 'Escape'/);
    assert.match(init, /function forceClose\(popup\)/);
  });
});

describe('pages load only what production serves', () => {
  it('every services/ and utils/ script a page loads is on the server allow-list', () => {
    const server = read('server.js');
    const a = server.indexOf('const STATIC_BROWSER_SERVICES =');
    const allow = new Function('return ' + server.slice(a, server.indexOf('app.use((req, res, next) => {', a)).replace('const STATIC_BROWSER_SERVICES =', '').trim().replace(/;$/, ''))();
    const refused = [];
    for (const f of fs.readdirSync(ROOT).filter(x => x.endsWith('.html'))) {
      for (const m of read(f).matchAll(/src="\.?\/?((?:services|utils)\/[^"?#]+)/g)) if (!allow.has(('/' + m[1]).toLowerCase())) refused.push(f + ' -> ' + m[1]);
    }
    // the Payroll Components Catalog tab was empty: its script was never loaded, and would have been refused
    assert.deepEqual(refused, []);
    assert.match(read('admin-onboarding-upload.html'), /services\/payroll-components-ui-controller\.js/);
  });
});

describe('bulk onboarding', () => {
  it('an unfilled template is reported as empty, not as unrecognised sheets', () => {
    assert.match(read('admin-onboarding-upload.js'), /The File Has No Rows Yet/);
  });
});

describe('labels people read', () => {
  it('no half-removed "&amp;" left in visible text', () => {
    const left = [];
    for (const f of fs.readdirSync(ROOT).filter(x => /\.(html|js)$/.test(x))) {
      const s = read(f);
      for (const m of s.matchAll(/(^|[^&a-zA-Z])amp; ?[0-9§]/g)) left.push(f + ': ' + s.slice(m.index, m.index + 30));
    }
    assert.deepEqual(left, []);
  });
  it('the dashboard shows no spec references', () => {
    const html = read('admin-dashboard.html').replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
    const left = html.match(/PRD ?(§|Section)[^<]{0,30}/g) || [];
    assert.deepEqual(left, []);
  });
});
