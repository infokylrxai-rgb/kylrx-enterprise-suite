// Sidebar menus, one source of truth: regroups the links on every admin page (MAIN MENU / People
// sidebar) and HR-portal page into the iOS groups below. Run: node tools/sync-sidebars.js [--dry]
const fs = require('fs');
const path = require('path');
const root = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(__dirname, '..');
const dry = process.argv.includes('--dry');

// href (without hash) -> [group, label, icon]. Order inside a group follows this table.
const ADMIN = [
  ['', 'admin-central-dashboard.html', 'Home', 'home'],
  ['', 'admin-notification-center.html', 'Approvals', 'inbox'],
  ['', 'admin-master-report.html', 'Master Report', 'table-2'],
  ['', 'admin-dashboard.html', 'Super Admin Console', 'shield-check'],

  ['People', 'admin-company-setup.html', 'Company setup', 'building-2'],
  ['People', 'admin-onboarding-upload.html', 'Smart Onboarding', 'user-plus'],
  ['People', 'admin-onboarding-config.html', 'Onboarding Setup', 'sliders-horizontal'],
  ['People', 'admin-role-management.html', 'Roles & Access', 'user-cog'],
  ['People', 'admin-manager-change.html', 'Manager Changes', 'git-pull-request'],
  ['People', 'admin-conversion-hub.html', 'Lifecycle', 'arrow-right-left'],
  ['People', 'admin-exit-management.html', 'Exits', 'log-out'],
  ['People', 'admin-asset-management.html', 'Assets', 'monitor'],
  ['People', 'admin-inactivity-monitor.html', 'Inactivity', 'radar'],

  ['Time & Pay', 'admin-attendance-monitor.html', 'Attendance', 'clock'],
  ['Time & Pay', 'admin-leave-management.html', 'Leave', 'calendar'],
  ['Time & Pay', 'admin-payroll-upload.html', 'Payroll', 'banknote'],
  ['Time & Pay', 'admin-payroll-disbursement.html', 'Disbursement', 'credit-card'],
  ['Time & Pay', 'admin-payroll-documents.html', 'Payslips & Docs', 'file-text'],
  ['Time & Pay', 'admin-bank-approvals.html', 'Bank Verifications', 'check-square'],
  ['Time & Pay', 'admin-bank-transfer.html', 'Bank Transfer', 'send'],
  ['Time & Pay', 'admin-payout-account.html', 'Payment Account', 'landmark'],
  ['Time & Pay', 'payroll-account-views.html', 'Payroll Accounts', 'wallet'],
  ['Time & Pay', 'admin-statutory-compliance.html', 'Statutory', 'scale'],

  ['Insights', 'admin-analysis.html', 'Analytics', 'pie-chart'],
  ['Insights', 'admin-hr-console.html', 'HR Console', 'bar-chart-3'],
  ['Insights', 'operational-dashboard.html', 'Operations', 'activity'],
  ['Insights', 'admin-onboarding-ai.html', 'AI Command Center', 'sparkles'],
  ['Insights', 'tvc-dashboard.html', 'TVC Workforce', 'users'],

  ['Workspace', 'admin-pms.html', 'Performance', 'target'],
  ['Workspace', 'admin-policy-center.html', 'Policies', 'book-open'],
  ['Workspace', 'admin-document-templates.html', 'Templates', 'file-text'],
  ['Workspace', 'admin-message.html', 'Messages', 'mail'],
  ['Workspace', 'admin-notifications.html', 'Notifications', 'bell'],
  ['Workspace', 'admin-privacy.html', 'Privacy (DPDP)', 'shield'],

  ['Build', 'admin-workflow-builder.html', 'Workflows', 'workflow'],
  ['Build', 'admin-automation-builder.html', 'Automations', 'git-merge'],
  ['Build', 'admin-assignment-matrix.html', 'Assignments', 'layers'],
  ['Build', 'admin-alert-builder.html', 'Alerts', 'bell-ring'],
  ['Build', 'admin-analytics-builder.html', 'Reports Builder', 'bar-chart-2'],
  ['Build', 'admin-dashboard-builder.html', 'Dashboard Builder', 'layout-grid'],
  ['Build', 'bulk-trigger-dashboard.html', 'Bulk Triggers', 'zap'],
  ['Build', 'controls-acceptance-hub.html', 'Controls', 'clipboard-check'],
  ['Build', 'admin-code-engine.html', 'Code Engine', 'code-2'],
];

const HR = [
  ['', 'hrms-dashboard.html', 'Home', 'home'],
  ['', 'admin-master-report.html', 'Master Report', 'table-2'],
  ['', 'hrms-notification.html', 'Notifications', 'bell'],
  ['', 'hrms-message.html', 'Messages', 'mail'],

  ['People', 'admin-company-setup.html', 'Company setup', 'building-2'],
  ['People', 'admin-onboarding-upload.html', 'Smart Onboarding', 'user-plus'],
  ['People', 'hrms-dashboard.html#bulk-onboarding', 'Onboarding', 'user-round-plus'],
  ['People', 'hrms-dashboard.html#recruitment', 'Recruitment', 'user-search'],
  ['People', 'hrms-dashboard.html#lifecycle', 'Lifecycle', 'arrow-right-left'],
  ['People', 'hrms-dashboard.html#org-structure', 'Org Structure', 'network'],
  ['People', 'hrms-dashboard.html#assets', 'Assets', 'monitor'],
  ['People', 'hrms-dashboard.html#upcoming-birthdays', 'Birthdays', 'cake'],

  ['Time & Pay', 'hrms-calendar.html', 'Leave & Attendance', 'calendar-check'],
  ['Time & Pay', 'hrms-dashboard.html#payroll', 'Payroll', 'banknote'],
  ['Time & Pay', 'payroll-disbursement.html', 'Disbursement', 'credit-card'],
  ['Time & Pay', 'hrms-dashboard.html#expenses', 'Expenses', 'receipt'],
  ['Time & Pay', 'statutory-compliance.html', 'Statutory', 'scale'],
  ['Time & Pay', 'hrms-dashboard.html#compliance', 'Compliance', 'shield-check'],

  ['Insights', 'hrms-dashboard.html#analytics', 'AI Insights', 'sparkles'],
  ['Insights', 'hrms-dashboard.html#pms', 'Performance', 'trending-up'],

  ['Workspace', 'hrms-workflow-builder.html', 'Workflows', 'workflow'],
  ['Workspace', 'admin-privacy.html', 'Privacy (DPDP)', 'shield'],
  ['Workspace', 'hrms-settings.html', 'Settings', 'settings'],
];

const esc = s => s.replace(/&(?!amp;|lt;|gt;|quot;|#)/g, '&amp;');
const pages = fs.readdirSync(root).filter(f => f.endsWith('.html'));
const unknown = {};
const report = [];
for (const f of pages) {
  const file = path.join(root, f);
  const html = fs.readFileSync(file, 'utf8');
  const open = html.indexOf('<nav class="nav-menu">');
  if (open < 0) continue;
  const close = html.indexOf('</nav>', open);
  const menu = html.slice(open + '<nav class="nav-menu">'.length, close);
  // admin menus start with Command Center (Home); HR-portal menus with the HRMS dashboard
  const isAdmin = /<div class="nav-item"><a href="admin-central-dashboard\.html"/.test(menu) || /nav-label">\s*MAIN MENU/.test(menu);
  const isHr = !isAdmin && (/nav-label">\s*Strategic Hub/.test(menu) || /<div class="nav-item"><a href="hrms-dashboard\.html"/.test(menu));
  if (!isAdmin && !isHr) continue;
  const table = isAdmin ? ADMIN : HR;
  // the links end where the Active Units block starts (admin) or at </nav>
  let end = menu.length;
  const au = menu.search(/<div class="nav-label"[^>]*>\s*(ACTIVE UNITS|Active Units)/i);
  if (au >= 0) end = au;
  const linksPart = menu.slice(0, end);
  const rest = menu.slice(end);
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const indentMatch = linksPart.match(/\n([ \t]*)<div class="nav-(label|item)/);
  const ind = indentMatch ? indentMatch[1] : '                ';

  const items = [];
  const re = /<div class="nav-item"[^>]*>\s*<a\s+([^>]*)>([\s\S]*?)<\/a>\s*<\/div>/g;
  let m;
  while ((m = re.exec(linksPart))) {
    const attrs = m[1];
    const href = (attrs.match(/href="([^"]*)"/) || [])[1];
    const active = /class="[^"]*\bactive\b/.test(attrs);
    const extra = attrs.replace(/href="[^"]*"/, '').replace(/class="[^"]*"/, '').trim();
    const label = (m[2].match(/<span>([\s\S]*?)<\/span>/) || [])[1];
    items.push({ href, active, extra, label });
  }
  // leftover non-link content (anything besides labels and items) must be empty
  const leftover = linksPart.replace(re, '').replace(/<div class="nav-label"[^>]*>[\s\S]*?<\/div>/g, '').replace(/<!--[\s\S]*?-->/g, '').trim();
  if (leftover) { report.push(f + ' LEFTOVER: ' + leftover.slice(0, 200)); continue; }

  const ALIAS = { 'admin-payroll-documents.html#disbursement': 'admin-payroll-disbursement.html', 'admin-payroll-documents.html#compliance': 'admin-statutory-compliance.html', '#upcoming-birthdays': 'hrms-dashboard.html#upcoming-birthdays' };
  const byHref = new Map();
  for (const it of items) { const k = ALIAS[it.href] || it.href; if (!byHref.has(k)) byHref.set(k, it); }
  for (const k of byHref.keys()) if (!table.find(r => r[1] === k)) unknown[k] = (unknown[k] || 0) + 1;
  const groups = new Map();
  const placed = [];
  table.forEach((row, i) => {
    let it = byHref.get(row[1]);
    if (!it) {
      if (row[1].includes('#upcoming-birthdays')) return; // only where the page already had it
      if (!fs.existsSync(path.join(root, row[1].split('#')[0]))) return;
      it = { href: row[1], active: false, extra: '' };
    }
    placed.push({ it, row, order: i });
  });
  placed.sort((a, b) => a.order - b.order);
  for (const p of placed) { const g = p.row[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(p); }
  const order = ['', 'People', 'Time & Pay', 'Insights', 'Workspace', 'Build'];
  let out = eol;
  for (const g of order) {
    if (!groups.has(g)) continue;
    if (g) out += eol + ind + '<div class="nav-label">' + esc(g) + '</div>' + eol;
    for (const { it, row } of groups.get(g)) {
      const cls = 'nav-link' + (it.active ? ' active' : '');
      const extra = it.extra ? ' ' + it.extra : '';
      out += ind + '<div class="nav-item"><a href="' + it.href + '" class="' + cls + '"' + extra + '><i data-lucide="' + row[3] + '"></i><span>' + esc(row[2]) + '</span></a></div>' + eol;
    }
  }
  out += eol + ind;
  const newMenu = out + rest.replace(/^\s*/, '');
  const next = html.slice(0, open + '<nav class="nav-menu">'.length) + newMenu + html.slice(close);
  report.push((isAdmin ? 'admin ' : 'hr    ') + f + ' links=' + placed.length + ' active=' + (placed.find(p => p.it.active) || { row: ['-', '', '-'] }).row[2]);
  if (!dry) fs.writeFileSync(file, next);
}
console.log(report.join('\n'));
console.log('unknown hrefs:', unknown);
