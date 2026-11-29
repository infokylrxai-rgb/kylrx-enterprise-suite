/**
 * How long each page takes in the browser, with the network taken out of it (every file and
 * API answer comes straight from disk or a stub, so what is left is the page's own work):
 *
 *   paint      first contentful paint (something on screen)
 *   ready      DOMContentLoaded
 *   blocking   main-thread time beyond 50ms in long tasks (the "frozen" feeling)
 *   script     total main-thread script time while loading
 *
 *   node tools/page-speed.js [pages...]     (default: every page)   LIMIT_MS=30
 */
const fs = require('fs');
const puppeteer = require('puppeteer');
const { ROOT, ORIGIN, prepareTab } = require('./page-harness');

const LIMIT = Number(process.env.LIMIT_MS || 30);
const pages = process.argv.slice(2).length ? process.argv.slice(2)
  : fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && !/^(demo|index|offline|404)\.html$/.test(f));

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const out = [];
  const queue = pages.slice();
  await Promise.all(Array.from({ length: Number(process.env.WORKERS || 3) }, async () => {
    while (queue.length) {
      const page = queue.shift();
      const tab = await browser.newPage();
      await tab.setViewport({ width: 1440, height: 900 });
      try {
        await prepareTab(tab, {});
        await tab.evaluateOnNewDocument(() => {
          window.__long = 0;
          try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true }); } catch (_) {}
        });
        await tab.goto(`${ORIGIN}/${page}`, { waitUntil: 'load', timeout: 30000 });
        await new Promise(r => setTimeout(r, 1500));
        const m = await tab.evaluate(() => {
          const nav = performance.getEntriesByType('navigation')[0] || {};
          const fcp = (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime;
          return { paint: Math.round(fcp || 0), ready: Math.round(nav.domContentLoadedEventEnd || 0), blocking: Math.round(window.__long || 0) };
        });
        const metrics = await tab.metrics();
        m.script = Math.round((metrics.ScriptDuration || 0) * 1000);
        out.push({ page, ...m });
      } catch (e) { out.push({ page, error: e.message.slice(0, 80) }); }
      await tab.close();
    }
  }));
  await browser.close();
  out.sort((a, b) => (b.blocking || 0) - (a.blocking || 0) || (b.paint || 0) - (a.paint || 0));
  for (const r of out) console.log(r.error ? `${r.page}: ${r.error}` : `${String(r.paint).padStart(5)}ms paint ${String(r.ready).padStart(5)}ms ready ${String(r.blocking).padStart(5)}ms blocking ${String(r.script).padStart(5)}ms script  ${r.page}`);
  const ok = out.filter(r => !r.error);
  const med = (k) => { const v = ok.map(r => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  console.log(`\n${ok.length} pages - median: paint ${med('paint')}ms, ready ${med('ready')}ms, blocking ${med('blocking')}ms, script ${med('script')}ms; within ${LIMIT}ms paint: ${ok.filter(r => r.paint <= LIMIT).length}`);
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
})();
