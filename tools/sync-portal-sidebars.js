// Employee and manager sidebars, iOS groups. Unlike the admin menu (tools/sync-sidebars.js),
// these links carry their own ids, click handlers and the Apps dropdown, so each existing
// link block is kept exactly as it is and only moved, renamed and given a new icon.
// Run: node tools/sync-portal-sidebars.js [--dry]
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const dry = process.argv.includes('--dry');

// original label (or new label, so a re-run is a no-op) -> [group, new label, icon]
const MANAGER = [
  ['', ['Dashboard Overview', 'Home'], 'Home', 'home'],
  ['', ['Notifications'], 'Notifications', 'bell'],
  ['', ['Messages'], 'Messages', 'mail'],
  ['My team', ['Team Management', 'Team'], 'Team', 'users-2'],
  ['My team', ['Workforce'], 'Workforce', 'users'],
  ['My team', ['Attendance Log', 'Attendance'], 'Attendance', 'clock'],
  ['My team', ['Leave & Holidays', 'Leave &amp; Holidays'], 'Leave &amp; Holidays', 'calendar'],
  ['My team', ['Performance (PMS)', 'Performance'], 'Performance', 'trending-up'],
  ['My team', ['Manager Goals', 'Goals'], 'Goals', 'target'],
  ['My team', ['Bulk Trigger &amp; Batches', 'Bulk Triggers'], 'Bulk Triggers', 'zap'],
  ['My team', ['Upcoming Birthdays', 'Birthdays'], 'Birthdays', 'cake'],
  ['Insights', ['Strategic HR Console', 'HR Console'], 'HR Console', 'bar-chart-3'],
  ['Insights', ['Analytics Hub', 'Analytics'], 'Analytics', 'pie-chart'],
  ['Me', ['My Documents', 'Documents'], 'Documents', 'file-text'],
  ['Me', ['My Assets', 'Assets'], 'Assets', 'monitor'],
  ['Me', ['Policies'], 'Policies', 'book-open'],
  ['Me', ['Security'], 'Security', 'shield-check'],
  ['Me', ['Privacy'], 'Privacy', 'shield'],
];
const EMPLOYEE = [
  ['', ['Dashboard', 'Home'], 'Home', 'home'],
  ['', ['Notifications'], 'Notifications', 'bell'],
  ['', ['Messages'], 'Messages', 'mail'],
  ['Time & Pay', ['Leave & Holidays', 'Leave &amp; Holidays'], 'Leave &amp; Holidays', 'calendar'],
  ['Time & Pay', ['Attendance Log', 'Attendance'], 'Attendance', 'clock'],
  ['Time & Pay', ['Account & Payroll View', 'Account &amp; Payroll View', 'Pay &amp; Bank'], 'Pay &amp; Bank', 'wallet'],
  ['Me', ['Performance (PMS)', 'Performance'], 'Performance', 'target'],
  ['Me', ['My Documents', 'Documents'], 'Documents', 'file-text'],
  ['Me', ['My Assets', 'Assets'], 'Assets', 'monitor'],
  ['Me', ['Policies'], 'Policies', 'book-open'],
  ['Me', ['Privacy'], 'Privacy', 'shield'],
  ['Me', ['Apps'], 'Apps', 'grid'],
];
const ORDER = { manager: ['', 'My team', 'Insights', 'Me'], employee: ['', 'Time & Pay', 'Me'] };

// top-level elements of the menu, each as its exact source text (balanced <div> blocks)
function children(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const start = src.indexOf('<', i);
    if (start < 0) break;
    if (src.startsWith('<!--', start)) { const e = src.indexOf('-->', start) + 3; out.push({ text: src.slice(start, e), comment: true }); i = e; continue; }
    if (!src.startsWith('<div', start)) throw new Error('unexpected top-level tag: ' + src.slice(start, start + 40));
    const re = /<div\b|<\/div>/g; re.lastIndex = start; let depth = 0, m;
    while ((m = re.exec(src))) { depth += m[0] === '</div>' ? -1 : 1; if (!depth) break; }
    const end = re.lastIndex;
    out.push({ text: src.slice(start, end) });
    i = end;
  }
  return out;
}

const report = [];
for (const f of fs.readdirSync(root).filter(n => /^(employee|manager)-.*\.html$/.test(n))) {
  const file = path.join(root, f);
  const html = fs.readFileSync(file, 'utf8');
  const open = html.search(/<nav class="nav-menu[^"]*">/);
  if (open < 0) continue;
  const openEnd = html.indexOf('>', open) + 1;
  const close = html.indexOf('</nav>', openEnd);
  const portal = f.startsWith('manager') ? 'manager' : 'employee';
  const table = portal === 'manager' ? MANAGER : EMPLOYEE;
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const ind = (html.slice(openEnd, close).match(/\n([ \t]*)<div/) || [, '                '])[1];

  const kids = children(html.slice(openEnd, close)).filter(k => !k.comment);
  const placed = [], tail = [], unknown = [];
  for (const k of kids) {
    const isItem = /^<div class="nav-item"/.test(k.text);
    const isGroupLabel = /^<div class="nav-label">[^<]*<\/div>$/.test(k.text); // plain section header
    if (isGroupLabel) continue; // rebuilt below
    if (!isItem) { tail.push(k.text); continue; } // custom-apps header and list, kept at the end
    const label = (k.text.match(/<span>([^<]*)<\/span>/) || [])[1];
    const i = table.findIndex(r => r[1].includes(label));
    if (i < 0) { unknown.push(label); tail.push(k.text); continue; }
    const row = table[i];
    let t = k.text.replace('<span>' + label + '</span>', '<span>' + row[2] + '</span>');
    t = t.replace(/data-lucide="[^"]*"/, 'data-lucide="' + row[3] + '"');
    placed.push({ t, row, i });
  }
  placed.sort((a, b) => a.i - b.i);
  let out = eol;
  for (const g of ORDER[portal]) {
    const items = placed.filter(p => p.row[0] === g);
    if (!items.length) continue;
    if (g) out += eol + ind + '<div class="nav-label">' + g.replace('&', '&amp;') + '</div>' + eol;
    for (const p of items) out += ind + p.t + eol;
  }
  for (const t of tail) out += eol + ind + t.replace('<span>CUSTOM APPS</span>', '<span>Custom Apps</span>') + eol;
  out += ind.slice(4);
  let next = html.slice(0, openEnd) + out + html.slice(close);
  if (!next.includes('kylrx-sidebar.css')) next = next.replace(/(\s*)(<link[^>]*href="kylrx-theme\.css[^"]*"[^>]*>)/, '$1<link rel="stylesheet" href="kylrx-sidebar.css">$1$2');
  // every portal shows the same "Onn HR" title next to the logo
  next = next.replace(/(<a [^>]*class="logo"[^>]*>\s*<img [^>]*>)(\s*)(<\/a>)/, '$1$2    <span class="logo-text">Onn HR</span>$2$3');
  report.push(f + ' links=' + placed.length + (unknown.length ? ' UNKNOWN=' + unknown.join(',') : '') + ' tail=' + tail.length);
  if (!dry) fs.writeFileSync(file, next);
}
console.log(report.join('\n'));
