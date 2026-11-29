/**
 * Opens every page in the harness and records the Firestore reads it makes on load, for
 * tests/page-reads.rules.test.mjs to replay against the real security rules. A read the
 * rules refuse is what shows "Some information on this page couldn't be loaded".
 *
 *   node tools/collect-reads.js            -> tests/fixtures/page-reads.json
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const { ROOT, ORIGIN, prepareTab } = require('./page-harness');

const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && !/^(demo|index|offline|404)\.html$/.test(f));

(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const all = [];
  const queue = pages.slice();
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const page = queue.shift();
      const tab = await browser.newPage();
      try {
        await prepareTab(tab, {});
        await tab.goto(`${ORIGIN}/${page}`, { waitUntil: 'load', timeout: 30000 });
        await new Promise(r => setTimeout(r, 4000));
        const reads = await tab.evaluate(() => window.__kylrxReads || JSON.parse(sessionStorage.getItem('__kylrxReads') || '[]')).catch(() => []);
        for (const r of reads) all.push({ ...r, page });
      } catch (e) { console.log('skipped', page, e.message.slice(0, 80)); }
      await tab.close();
    }
  }));
  await browser.close();
  // one entry per distinct read; the pages that make it are listed
  const byKey = new Map();
  for (const r of all) {
    const shape = r.path.split('/').map((s, i) => (i % 2 ? '*' : s)).join('/');
    const key = [r.doc ? 'doc' : 'list', shape, JSON.stringify(r.constraints.filter(c => c.kind === 'where').map(c => [c.field, c.op]))].join(' ');
    if (!byKey.has(key)) byKey.set(key, { ...r, pages: [] });
    if (!byKey.get(key).pages.includes(r.page)) byKey.get(key).pages.push(r.page);
  }
  const out = [...byKey.values()].map(({ page, how, ...r }) => r);
  fs.writeFileSync(path.join(ROOT, 'tests', 'fixtures', 'page-reads.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(all.length, 'reads,', out.length, 'distinct, from', pages.length, 'pages');
})();
