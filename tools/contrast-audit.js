/**
 * Renders a page in headless Chrome in a chosen theme and measures the contrast of
 * every visible piece of text against the background actually behind it.
 *
 *   node tools/contrast-audit.js admin-document-templates.html [dark|light]
 *
 * The page is served from disk. Firebase is stubbed as a signed-in admin, and /api/
 * calls are answered from fixtures, so the page renders its real content without a
 * live backend. Prints each text that falls below WCAG AA (4.5:1, or 3:1 for large
 * text) and exits non-zero if any does.
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const { ROOT, ORIGIN, prepareTab } = require('./page-harness');
const page = process.argv[2] || 'admin-document-templates.html';
const theme = process.argv[3] || 'dark';

// The write log so far; the longest one seen is kept, since a save that leaves the page can be
// read mid-navigation (it throws) or from a page that has not logged anything yet.
let writesSeen = 0;
async function saveWrites(tab) {
  try {
    const w = await tab.evaluate(() => window.__kylrxWrites || JSON.parse(sessionStorage.getItem('__kylrxWrites') || '[]'));
    if (w.length >= writesSeen) { writesSeen = w.length; fs.writeFileSync(process.env.WRITES_OUT, JSON.stringify(w, null, 1)); }
  } catch (_) {}
}

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1366, height: 900 });
  const { pageErrors } = await prepareTab(tab, { theme, allConsole: !!process.env.ALL_CONSOLE, failFirst: !!process.env.FAIL_FIRST });
  await tab.goto(`${ORIGIN}/${page}`, { waitUntil: 'load', timeout: 30000 });
  await new Promise(r => setTimeout(r, 4500));
  // CLICK=<selector>: open a menu or dialog first, so it is checked and pictured too
  if (process.env.CLICK) { await tab.click(process.env.CLICK); await new Promise(r => setTimeout(r, 400)); }
  // UPLOAD=<file>: choose it through the page's own file input (the Bulk File Upload tab), as a person does
  let upload = null;
  if (process.env.UPLOAD) {
    const tabBtn = await tab.$('#tabBulk'); if (tabBtn) await tabBtn.click();
    const input = await tab.$('#fileInput');
    if (!input) upload = { error: 'no #fileInput on the page' };
    else {
      if (process.env.VIA_DROPZONE) {
        // the way a person starts: click the drop zone and pick the file in the chooser
        const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click('#dropZone')]);
        await chooser.accept([process.env.UPLOAD]);
      } else {
        await input.uploadFile(process.env.UPLOAD);
      }
      await new Promise(r => setTimeout(r, 5000));
      // AFTER_CLICK=<selector>: press a button once the previews are up (e.g. an Ingest button)
      // AFTER_CLICK may list several selectors separated by | : each is pressed in turn and
      // what the page then says is recorded, so every save button can be checked in one go.
      const clicks = [];
      for (const sel of (process.env.AFTER_CLICK || '').split('|').filter(Boolean)) {
        const found = await tab.evaluate((q) => { const el = document.querySelector(q); if (!el) return false; el.scrollIntoView(); return true; }, sel);
        if (!found) { clicks.push({ sel, said: 'BUTTON NOT FOUND' }); continue; }
        await tab.click(sel); await new Promise(r => setTimeout(r, 2500));
        let said;
        try { said = await tab.evaluate(() => { const o = document.getElementById('customAlertOverlay'); const t = (document.getElementById('customAlertTitle') || {}).textContent || ''; const m = (document.getElementById('customAlertMsg') || {}).textContent || ''; const vis = o && getComputedStyle(o).display !== 'none' && getComputedStyle(o).visibility !== 'hidden' && getComputedStyle(o).opacity !== '0'; if (o) { o.style.display = 'none'; o.classList.remove('active', 'show'); } return vis ? t + ' | ' + m.replace(/\s+/g, ' ').slice(0, 160) : '(no message)'; });; } catch (e) { said = "(page navigated to " + tab.url() + ")"; }
        clicks.push({ sel, said }); console.log('CLICK ' + sel + ' => ' + said);
        // WRITES_OUT=<file>: every write so far, saved after each click so a save that leaves the page keeps its writes
        if (process.env.WRITES_OUT) await saveWrites(tab);
      }
      if (process.env.WRITES_OUT) { await new Promise(r => setTimeout(r, 3000)); await saveWrites(tab); }
      global.__clicks = clicks;
      if (process.env.EVAL_AFTER) { try { console.log('EVAL:', JSON.stringify(await tab.evaluate(process.env.EVAL_AFTER))); } catch (e) { console.log('EVAL failed:', e.message); } }
      upload = await tab.evaluate(() => {
        const shown = (el) => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden') return false; } return true; };
        const titles = [...document.querySelectorAll('[id$="ParseResultTitle"], #parseResultMeta')].filter(e => e.textContent.trim() && shown(e)).map(e => e.textContent.trim().slice(0, 60));
        const refs = [...document.querySelectorAll('#referenceImportResults h3')].map(e => e.textContent.trim());
        const modal = document.getElementById('customAlertOverlay') || document.getElementById('customAlertModal');
        const alert = modal && shown(modal) ? ((document.getElementById('customAlertTitle') || {}).textContent || '') + ' | ' + ((document.getElementById('customAlertMsg') || {}).textContent || '').slice(0, 300) : null;
        return { titles, refs, alert };
      });
    }
  }
  if (process.env.TYPE) { await tab.keyboard.type(process.env.TYPE, { delay: 30 }); await new Promise(r => setTimeout(r, 300)); }

  const result = await tab.evaluate(() => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
    function bgOf(el) {
      const layers = [];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') {
          // a picture: unknowable, skip. A colour-only gradient: its average colour (an inline
          // light gradient used to hide light-on-light text in dark mode from this audit)
          if (/url\(/.test(cs.backgroundImage)) return null;
          if (/text/.test(cs.backgroundClip || cs.webkitBackgroundClip || '')) return null;   // gradient-filled text
          const stops = (cs.backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(parse).filter(Boolean);
          if (!stops.length) return null;
          // transparent stops add see-through, not their (meaningless) colour
          const wa = stops.reduce((s, c) => s + c.a, 0);
          if (wa > 0) {
            const avg = k => stops.reduce((s, c) => s + c[k] * c.a, 0) / wa;
            const g = { r: avg('r'), g: avg('g'), b: avg('b'), a: wa / stops.length };
            layers.push(g); if (g.a >= 1) break;
          }
        }
        const c = parse(cs.backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out);
      return out;
    }
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    while (walker.nextNode()) {
      const t = walker.currentNode;
      const text = t.textContent.trim();
      const el = t.parentElement;
      if (!text || !el || seen.has(el)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
      let hidden = false;
      for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0) { hidden = true; break; } }
      if (hidden) continue;
      const fg = parse(cs.color); const bg = bgOf(el);
      if (!fg || !bg) continue;
      const f = blend(fg, bg);
      const L1 = lum(f), L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const size = parseFloat(cs.fontSize), weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : 4.5;
      checked++;
      if (ratio < need) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), need, color: cs.color, bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`, sel: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') });
    }
    return { theme: document.documentElement.getAttribute('data-theme'), checked, failures, bodyBg: getComputedStyle(document.body).backgroundColor, cards: document.querySelectorAll('#template-grid > *').length,
      faIcons: document.querySelectorAll('i.fa, i.fas, i.far, i.fab, i.fa-solid, i.fa-regular, i[class*=" fa-"]').length,
      faFontLoaded: document.fonts.check('900 16px "Font Awesome 6 Free"') && [...document.fonts].some(f => /Font Awesome/.test(f.family) && f.status === 'loaded'),
      lucideUnconverted: document.querySelectorAll('i[data-lucide]').length,
      lucideSvgs: document.querySelectorAll('svg.lucide').length, loadError: /Could not load templates/.test(document.body.innerText) };
  });
  await tab.screenshot({ path: path.join(process.env.CONTRAST_SHOT_DIR || ROOT, `contrast-${page.replace('.html', '')}-${theme}.png`) });
  await browser.close();
  if (upload) console.log('UPLOAD:', JSON.stringify(upload, null, 1));
  if (global.__clicks) for (const c of global.__clicks) console.log('CLICK ' + c.sel + ' => ' + c.said);
  if (pageErrors.length) console.log('PAGE ERRORS:\n  ' + pageErrors.slice(0, 12).join('\n  '));
  console.log(`${page} [${result.theme}] body ${result.bodyBg}; ${result.cards} cards; load error shown: ${result.loadError}; icons: FA ${result.faIcons} (font loaded: ${result.faFontLoaded}), lucide svg ${result.lucideSvgs}, unconverted ${result.lucideUnconverted}; ${result.checked} texts checked; ${result.failures.length} below AA`);
  const grouped = {};
  for (const f of result.failures) { const k = f.color + ' on ' + f.bg; (grouped[k] ||= []).push(f); }
  for (const [k, list] of Object.entries(grouped).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(list.length).padStart(3)} x ${k} (ratio ${list[0].ratio}, need ${list[0].need}) e.g. "${list[0].text}" <${list[0].sel}>`);
  }
  process.exitCode = result.failures.length ? 1 : 0;
})().catch(err => { console.error(err); process.exit(2); });
