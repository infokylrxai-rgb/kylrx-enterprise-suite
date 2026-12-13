/*
 * The words and targets of every guided tour (kylrx-tour.js draws them).
 *
 *   HOME   one tour per portal home page, keyed by portal (employee, manager, hr, admin)
 *   PAGES  one short tour per page, keyed by the page's file name
 *
 * A step: { sel: [css, ...] (first visible match is lit up; none = a card in the middle),
 *           title, body: [paragraphs, **bold** allowed],
 *           optional: true  -> skipped when its target is not on screen (it appears only sometimes),
 *           menu: true      -> a menu link; if hidden, the card says where to find it,
 *           done: true, todo: [[text, href|null], ...] -> a closing checklist }
 */
window.KYLRX_TOURS = (function () {
  'use strict';
  const menu = (href) => [`.sidebar a[href="${href}"]`, `nav a[href="${href}"]`, `a[href="${href}"]`];
  const PASSWORD = ['[data-kylrx-change-password]'];
  const LOGOUT = ['#logoutBtn', '.btn-logout-mini'];

  // ---- Home page tours, one per portal
  const HOME = {
    employee: [
      { title: 'Welcome to Kylrx AI', body: ['This short tour shows you where everything is. It takes about a minute.', 'Click **Next** (or press the → key) to move on. You can stop any time with **Skip tour**, and watch it again later with the **Tour** button at the bottom of the screen.'] },
      { sel: ['.sidebar', '#sidebar'], title: 'Your menu', body: ['Every page you need is in this menu on the left. Click a name to open that page. **Home** always brings you back here.'] },
      { sel: ['#kylrxNavFind'], title: 'Find a page', body: ['Type part of a page name here, like **leave** or **pay**, and press **Enter** to open it. Press the **/** key anywhere to jump to this box.'] },
      { sel: ['#punchBtn', '.punch-btn'], title: 'Mark your attendance', body: ['Click **Punch In** when you start work and **Punch Out** when you finish. That is your attendance for the day.', 'Forgot to punch? Tell your manager; they can correct it.'] },
      { sel: ['.quick-actions-container'], title: 'Quick actions', body: ['Shortcuts for the things people do most: documents, attendance, leave, payslips and tasks. Click one to open it right here.'] },
      { menu: true, sel: menu('employee-leave.html'), title: 'Leave & Holidays', body: ['Apply for leave, see how many leave days you have left, and see the company holiday list.', 'Your manager gets your request and approves it. You get a notification when they do.'] },
      { menu: true, sel: menu('employee-attendance-log.html'), title: 'Attendance', body: ['Your punch-in and punch-out times for every day, and your total hours.'] },
      { menu: true, sel: menu('employee-docs.html'), title: 'Documents', body: ['Your letters and files from the company, like your offer letter. You can download them here.'] },
      { menu: true, sel: menu('employee-policy.html'), title: 'Policies', body: ['Company rules you need to read. Open each one and click to say you have read it.'] },
      { menu: true, sel: menu('employee-appraisal.html'), title: 'Performance', body: ['Your goals and your reviews. Your manager adds goals; you update your progress.'] },
      { menu: true, sel: menu('employee-notifications.html'), title: 'Notifications', body: ['Every update for you: leave approved, payslip ready, new policy and more.'] },
      { menu: true, sel: menu('employee-message.html'), title: 'Messages', body: ['Send a message to HR or your manager.'] },
      { sel: PASSWORD, title: 'Change your password first', body: ['You signed in with a temporary password. Click **Change password** now and choose one only you know: at least 8 characters, with a letter and a number.'] },
      { sel: LOGOUT, title: 'Logout', body: ['When you finish, click **Logout**, especially on a shared computer.'] },
      { done: true, title: 'You are ready', body: ['Do these now, in this order:'], todo: [
        ['Change your password', 'account-password.html'],
        ['Punch in for today', null],
        ['Look at your documents', 'employee-docs.html'],
        ['Read and accept the company policies', 'employee-policy.html'],
        ['Look at your leave balance', 'employee-leave.html']
      ] }
    ],
    manager: [
      { title: 'Welcome, manager', body: ['This tour shows where you look after your team. It takes about a minute.', 'Click **Next** (or press →). **Skip tour** stops it, and the **Tour** button at the bottom brings it back.'] },
      { sel: ['#sidebar', '.sidebar'], title: 'Your menu', body: ['Team pages are at the top, your own pages further down. **Home** always brings you back here.'] },
      { sel: ['#kylrxNavFind'], title: 'Find a page', body: ['Type part of a page name here, like **leave** or **pay**, and press **Enter** to open it. Press the **/** key anywhere to jump to this box.'] },
      { sel: ['.quick-actions-container'], title: 'Quick actions', body: ['Shortcuts for your own attendance, leave, documents and tasks.'] },
      { menu: true, sel: menu('manager-workforce.html'), title: 'Workforce', body: ['Everyone in your team: who they are, their role and how to reach them.'] },
      { menu: true, sel: menu('manager-attendance.html'), title: 'Attendance', body: ['Your own attendance log. Punch in and out here too, and download it for Excel.'] },
      { menu: true, sel: menu('manager-calendar.html'), title: 'Leave & Holidays', body: ['The company holiday calendar, and **Request Time Off** for your own leave.', 'Your team\u2019s leave requests are approved by HR or an admin.'] },
      { menu: true, sel: menu('manager-performance.html'), title: 'Performance', body: ['Give your team goals and work, check what they send back, and run reviews.'] },
      { menu: true, sel: menu('manager-assets.html#goals'), title: 'Goals', body: ['Give each person goals, then follow their progress during the year.'] },
      { menu: true, sel: menu('manager-notification.html'), title: 'Notifications', body: ['Updates for you and your team.'] },
      { menu: true, sel: menu('manager-message.html'), title: 'Messages', body: ['Talk to your team or to HR.'] },
      { sel: PASSWORD, title: 'Change your password first', body: ['If you signed in with a temporary password, click **Change password** now and choose one only you know.'] },
      { sel: LOGOUT, title: 'Logout', body: ['Click **Logout** when you finish.'] },
      { done: true, title: 'You are ready', body: ['A good first day as a manager:'], todo: [
        ['Change your password', 'account-password.html'],
        ['Look at your team in Workforce', 'manager-workforce.html'],
        ['Give your team goals in Performance', 'manager-performance.html'],
        ['Review your team\u2019s end-of-day reports (Review EODs on Home)', null]
      ] }
    ],
    hr: [
      { title: 'Welcome to the HR portal', body: ['This tour shows where you add people and look after them. It takes about a minute.', 'Click **Next** (or press →). **Skip tour** stops it; the **Tour** button at the bottom brings it back.'] },
      { sel: ['.sidebar', '#sidebar'], title: 'Your menu', body: ['Every HR page is in this menu. **Home** always brings you back here.'] },
      { sel: ['#kylrxNavFind'], title: 'Find a page', body: ['Type part of a page name here, like **leave** or **pay**, and press **Enter** to open it. Press the **/** key anywhere to jump to this box.'] },
      { sel: ['.search-bar-container', '.top-search-input'], title: 'Search', body: ['Type a person’s name or a page name to jump straight to it.'] },
      { sel: ['.btn-punch-in'], title: 'Your own attendance', body: ['HR people punch in and out too. Click here when you start work.'] },
      { menu: true, sel: menu('admin-onboarding-upload.html'), title: 'Smart Onboarding', body: ['Add many people at once from the Excel template, then click **Issue Logins & Invites** so they can sign in.'] },
      { menu: true, sel: menu('hrms-dashboard.html#bulk-onboarding'), title: 'Onboarding', body: ['Add one person by typing (**Single Manual Onboard**) or many from a spreadsheet (**Bulk Upload**).', '**Onboarding Compliance** shows new joiners who still owe documents.'] },
      { menu: true, sel: menu('hrms-dashboard.html#lifecycle'), title: 'Lifecycle', body: ['Change someone\u2019s type, for example from intern to full-time, with **Execute Conversion**.'] },
      { menu: true, sel: menu('hrms-dashboard.html#org-structure'), title: 'Org Structure', body: ['Your legal entities, business units, and how employee numbers look (for example EMP0001).'] },
      { menu: true, sel: menu('hrms-calendar.html'), title: 'Leave & Attendance', body: ['The holiday and leave calendar. Click a date to **Declare Holiday** for the whole company.', 'Attendance fixes people ask for are on Home, under **Review Regularization Requests**.'] },
      { menu: true, sel: menu('hrms-dashboard.html#payroll'), title: 'Payroll', body: ['Make the month\u2019s payslips (**Pay Slip Generator**) and the bank file for salaries (**Bank Transfer Export**).'] },
      { menu: true, sel: menu('statutory-compliance.html'), title: 'Statutory', body: ['Government rules like PF, ESIC and TDS.'] },
      { menu: true, sel: menu('hrms-notification.html'), title: 'Notifications', body: ['Things waiting for HR, and updates from across the company.'] },
      { sel: PASSWORD, title: 'Change your password first', body: ['If you signed in with a temporary password, click **Change password** now.'] },
      { sel: LOGOUT, title: 'Logout', body: ['Click **Logout** when you finish.'] },
      { done: true, title: 'You are ready', body: ['A good first day in HR:'], todo: [
        ['Change your password', 'account-password.html'],
        ['Add your people in Smart Onboarding', 'admin-onboarding-upload.html'],
        ['Check the leave and holiday calendar', 'hrms-calendar.html']
      ] }
    ],
    admin: [
      { title: 'Welcome, admin', body: ['You run your company on Kylrx AI. This tour shows where everything is and the order to set things up. It takes about two minutes.', 'Click **Next** (or press →). **Skip tour** stops it; the **Tour** button at the bottom brings it back.'] },
      { sel: ['#layout-sidebar', '.sidebar'], title: 'Your menu', body: ['Every admin page is in this menu, in groups: people, time, money, messages, reports and settings. Click a group name to open or close it.'] },
      { sel: ['#kylrxNavFind'], title: 'Find a page', body: ['Type part of a page name here, like **leave** or **pay**, and press **Enter** to open it. Press the **/** key anywhere to jump to this box.'] },
      { sel: ['.top-search-input', '.search-icon'], title: 'Search', body: ['Type a page name or a person’s name to jump straight there. This is the fastest way around.'] },
      { sel: ['.quick-actions-container'], title: 'Quick actions', body: ['Shortcuts for your own attendance, leave, documents and tasks.'] },
      { menu: true, sel: menu('admin-company-setup.html'), title: 'Step 1: Company setup', body: ['Start here. Choose how employee numbers look (for example ACM-0001) and add your departments.'] },
      { menu: true, sel: menu('admin-onboarding-upload.html'), title: 'Step 2: Smart Onboarding', body: ['Add your company details (PAN, TAN, GSTIN), then your people from the Excel template.', 'Then click **Issue Logins & Invites**: everyone gets a sign-in and a welcome email.'] },
      { menu: true, sel: menu('admin-role-management.html'), title: 'Step 3: Roles & Access', body: ['Choose who is a manager, HR, payroll or admin.', 'Make **a second Super Admin**, so your company is never locked out if one admin leaves.'] },
      { menu: true, sel: menu('admin-payout-account.html'), title: 'Step 4: Payment Account', body: ['Only if you pay salaries through Kylrx AI: connect your company’s own Cashfree account. Start in **Test** mode.'] },
      { menu: true, sel: menu('admin-notification-center.html'), title: 'Approvals', body: ['Everything waiting for an admin to say yes or no: leave, changes, payments and more.'] },
      { menu: true, sel: menu('admin-payroll-upload.html'), title: 'Payroll', body: ['Upload the month\u2019s payroll sheet here. Then make payslips and pay salaries in **Payslips & Docs**.', 'By default a second admin must approve each payment, so one person cannot send money alone.'] },
      { menu: true, sel: menu('bulk-trigger-dashboard.html'), title: 'Bulk Triggers', body: ['Send invites, announcements or reminders to many people at once.'] },
      { menu: true, sel: menu('admin-master-report.html'), title: 'Master Report', body: ['Every person and every number in one big table you can filter and download.'] },
      { menu: true, sel: menu('admin-settings.html'), title: 'Settings', body: ['Company name, timezone, security, email, holidays, PF and tax rules, and more.', 'Each tab has its own **Save** button. Click it before you move to another tab.'] },
      { sel: PASSWORD, title: 'Change your password first', body: ['If you signed in with a temporary password, click **Change password** now and choose one only you know.'] },
      { sel: LOGOUT, title: 'Logout', body: ['Click **Logout** when you finish.'] },
      { done: true, title: 'You are ready', body: ['Set up your company in this order:'], todo: [
        ['Change your password', 'account-password.html'],
        ['Company setup: employee codes and departments', 'admin-company-setup.html'],
        ['Smart Onboarding: company details and people', 'admin-onboarding-upload.html'],
        ['Roles & Access: add a second Super Admin', 'admin-role-management.html'],
        ['Payment Account: connect Cashfree in Test mode', 'admin-payout-account.html']
      ] }
    ]
  };


  // ---- Page tours (the first visit to each page)
  const PAGES = {
    // ----- Admin portal
    'admin-central-dashboard.html': [
      { sel: ['#widget-critical_alerts', '#criticalAlertsList'], title: 'The most important numbers', body: ['Boxes (widgets) with what needs you now: critical alerts, pending approvals and action items.'] },
      { sel: ['#commandGrid'], title: 'Company at a glance', body: ['Workforce, attendance, payroll, performance, exits and policy, each in its own box.'] },
      { sel: ['[onclick^="refreshDashboardData"]'], title: 'Refresh', body: ['Gets the newest numbers.'] },
      { sel: ['[onclick^="toggleCustomizerDrawer"]'], title: 'Customize Widgets', body: ['Pick which boxes show. Tick or untick them and click **Save**. **Reset** puts it back to normal.'] }
    ],
    'admin-notification-center.html': [
      { sel: ['#kpi-critical-card', '#kpi-approvals-card'], title: 'Everything waiting for you', body: ['One inbox for everything that needs an admin’s decision: leave, attendance fixes, payroll, exits and more.'] },
      { sel: ['#tab-actionable'], title: 'Actionable Work', body: ['Things you must decide. **Information Stream** next to it is things only to read.'] },
      { sel: ['[onclick^="selectFacet(\'approvals\')"]', '[onclick^="selectFacet(\'all\')"]'], title: 'Show one kind', body: ['Show only **Critical**, **Due Today**, **Approvals**, **Payroll** and so on.'] },
      { sel: ['#feed-container'], title: 'Decide on an item', body: ['Click an item, choose approve or reject in **Decision**, write why, and click **Confirm Resolution**.', 'Can’t decide? **Escalate** sends it to someone else.'] },
      { sel: ['#btn-refresh'], title: 'Refresh Feed', body: ['Checks for new items. **Mark Notices Read** marks all the reading items as read.'] }
    ],
    'admin-master-report.html': [
      { sel: ['#mrTable'], title: 'Every person in one table', body: ['Each employee with all their details. Admins and HR see bank and PAN numbers in full.'] },
      { sel: ['.mr-chip'], title: 'Filter', body: ['Show **All**, or only **Active**, **Resigned** or **Exited** people.'] },
      { sel: ['#mrSearch'], title: 'Find someone', body: ['Type a name to find a person.'] },
      { sel: ['#mrExport'], title: 'Export CSV', body: ['Downloads the table. It opens in Excel.'] }
    ],
    'admin-company-setup.html': [
      { sel: ['#formatForm'], title: 'Employee code format', body: ['How employee numbers look. Type your **Company code** (like KYL), choose the **Running number digits** and the **First number**, and tick any extra parts you want.'] },
      { sel: ['#formatSave'], title: 'Save format', body: ['New people get numbers in this format.'] },
      { sel: ['#deptForm'], title: 'Departments', body: ['Type a **Department name** and a short **Code**, like Engineering and ENG, then click **Add department**.'] },
      { sel: ['#freshCard'], optional: true, title: 'Start fresh', body: ['Removes test data so you can begin with real data. It cannot be undone, so click **Download backup** first.'] }
    ],
    'admin-onboarding-upload.html': [
      { sel: ['#btnDownloadBanner'], title: 'Start from the template', body: ['Download the Kylrx import template. Each tab in it is one kind of information: business units, departments, shifts, holidays, salaries, employees and more.'] },
      { sel: ['#tabBulk'], title: 'Bulk File Upload', body: ['Upload the filled-in template. The app shows what it read; click **Ingest …** on each part to save it, or **Discard …** to throw it away.'] },
      { sel: ['#tabManual'], title: 'Manual Data Entry Form', body: ['Or type your company details yourself: names, address, **PAN**, **TAN**, **GSTIN** and more. Click **Save Organization**.'] },
      { sel: ['#setupMethodTabs'], title: 'One kind at a time', body: ['These tabs let you type in, or upload, just one kind of information, like **Shifts & Week-offs** or **Holiday Calendars**.'] },
      { sel: ['#btnIssueLogins'], title: 'Issue Logins & Invites', body: ['Uploading people does not let them sign in yet. Click this: each person without a login gets one, plus a welcome email with a temporary password.'] }
    ],
    'admin-onboarding-config.html': [
      { sel: ['#workflowCanvas'], title: 'Steps for new joiners', body: ['The steps a new joiner goes through, like documents, IT setup and the first-day checklist. Arrange them here.'] },
      { sel: ['#btnPreview'], title: 'Preview', body: ['Shows the steps the way a new joiner will see them. Nothing is sent.'] },
      { sel: ['#btnPublish'], title: 'Publish Flow', body: ['Makes your joining steps live for new joiners.'] }
    ],
    'admin-role-management.html': [
      { sel: ['#rmList select', '#rmList'], title: 'Change someone’s role', body: ['Find the person and pick their new role from the drop-down. The app asks **Change role?**; click **Change role**.', 'You can’t change your own role, and only a Super Admin can make someone a Super Admin.'] },
      { sel: ['#rmFilters'], title: 'Filter by role', body: ['Show only people with one role, or people with **No login** yet.'] },
      { sel: ['#rmSearch'], title: 'Find someone', body: ['Type a name to find a person. **Refresh** loads the newest list.'] },
      { sel: ['#rmRoles'], title: 'What each role can do', body: ['Read this before you choose. Tip: make a second Super Admin, so your company is never locked out.'] }
    ],
    'admin-manager-change.html': [
      { sel: ['#btnInitiateChange'], title: 'New Change Request', body: ['Move someone to a new manager or department. Fill in the form and click **Propose Transfer**. Nothing changes yet.'] },
      { sel: ['.request-table', 'table'], title: 'Governance Queue', body: ['Requests waiting. An approver opens one and clicks **Approve & Execute**, or **Reject**.'] }
    ],
    'admin-conversion-hub.html': [
      { sel: ['#empSearch'], title: 'Pick the person', body: ['Search by name, employee ID or email, or click **View All**.'] },
      { sel: ['#btnBrowseAll'], title: 'View All', body: ['Lists everyone so you can pick a person.'] },
      { sel: ['#conversionLogs'], title: 'What changed', body: ['Set the new type and the day it starts, fill in what changes (job title, department, salary, manager) and click **Initiate Conversion**. Past changes are listed here.'] }
    ],
    'admin-exit-management.html': [
      { sel: ['[onclick^="toggleExitModal(true)"]'], title: 'Initiate Exit', body: ['When someone leaves: pick the person, the **Last Working Day**, the **Exit Type** and the reason, then click **Launch Exit Process**.'] },
      { sel: ['#labelReview'], title: 'The four stages', body: ['Each exit moves through **Under Review**, **Notice Period**, **Clearance Pending** and **F&F Pending** (final pay).'] },
      { sel: ['#checklistContainer'], title: 'Offboarding Checklist', body: ['Work through it: return of laptop and ID, handover, final pay.'] },
      { sel: ['[onclick^="toggleAnalyticsModal(true)"]'], title: 'Exit Analytics', body: ['Charts of why people leave.'] }
    ],
    'admin-asset-management.html': [
      { sel: ['[onclick^="toggleAssetModal(true)"]'], title: 'Add New Asset', body: ['Add a company thing, like a laptop, phone or ID card. **Auto-generate Tag** makes its label number; **Initialize Asset** saves it.'] },
      { sel: ['#assetGrid'], title: 'Your inventory', body: ['Every item and who has it. Click **Assign** on an item to give it to someone.'] },
      { sel: ['[onclick^="togglePrintModal(true)"]'], title: 'Print Labels', body: ['Sticker labels for your items.'] },
      { sel: ['#transactionHistory'], title: 'Recent Asset Transactions', body: ['Who was given what, and when.'] }
    ],
    'admin-inactivity-monitor.html': [
      { sel: ['#countPending'], title: 'People who have gone quiet', body: ['Finds people and candidates who have not answered or signed in for too long.'] },
      { sel: ['#btnOpenRules'], title: 'Automation Rules', body: ['Set when someone counts as inactive, and how long removed candidates stay in the Trash. **Save Rules** keeps changes.'] },
      { sel: ['#runSimulation'], title: 'Run Sync Now', body: ['Checks everyone again straight away, instead of waiting for the automatic check.'] },
      { sel: ['#inactivityList'], title: 'Critical Inactivity Alerts', body: ['People with no activity for too long. **Suspended Only** shows only suspended people.'] },
      { sel: ['[onclick^="window.emptyTrashHandler"]'], title: 'Candidate Trash Bin', body: ['Removed candidates wait here. **Empty Trash** deletes them for good; it cannot be undone.'] }
    ],
    'admin-attendance-monitor.html': [
      { sel: ['.att-preset-btn'], title: 'Pick the days', body: ['**Today**, **This Week**, **This Month**, **Last Month** or **Custom Range**.'] },
      { sel: ['[data-tab="ALL"]'], title: 'Who was in', body: ['Show **Present**, **Late Arrivals** or **Absent** people. The number is how many.'] },
      { sel: ['#btnOpenRecordAttendanceModal'], title: 'Record Attendance / Override', body: ['Fix someone’s day by hand: pick the person and date, type the punch times, pick the status and write why. Click **Save & Sync to Firebase**.'] },
      { sel: ['#btnExportAttendanceExcel'], title: 'Download Report (.xlsx)', body: ['Saves the attendance report as an Excel file.'] }
    ],
    'admin-leave-management.html': [
      { sel: ['#heatmap'], title: 'Monthly Leave Heatmap', body: ['Which days many people are away. Darker days mean more people away. **Previous** and **Next** change the month.'] },
      { sel: ['[onclick^="togglePolicyModal(true)"]'], title: 'New Policy', body: ['Make a leave rule: title, leave type, days per year and how days build up. Click **Deploy Policy**.'] },
      { sel: ['#deptRosterList'], title: 'Weekly offs', body: ['Set each department’s weekly off days, like Saturday and Sunday.'] },
      { sel: ['[onclick^="window.downloadHolidayCSVTempl"]'], title: 'Load in bulk', body: ['Download a blank holiday or leave-type sheet, fill it in, and click **Upload CSV / Excel**.'] }
    ],
    'admin-payroll-upload.html': [
      { sel: ['#btnDownloadTemplate'], title: 'Get Template', body: ['Downloads the salary sheet. Don’t change or move the column names in row 1. Fill one row per employee; the **Employee ID** must match exactly.'] },
      { sel: ['#dropZone'], title: 'Drop Finance Manifest', body: ['Drag your filled-in file here, then click **Confirm Schema & Parse**. Fix any **Validation Warnings** and upload again.'] },
      { sel: ['#btnFinalize'], title: 'Initialize Payroll', body: ['When there are no warnings, click this to save the month’s salary numbers. Then make payslips and pay in **Payslips & Docs**.'] }
    ],
    'admin-payroll-documents.html': [
      { sel: ['#tabBtnDocs'], title: 'Three parts', body: ['**Document Center** makes payslips and letters, **Pay salaries** pays everyone, and **Statutory Compliance** does the government filings.'] },
      { sel: ['#tabContentDocs h3', '#tabContentDocs'], title: 'Make payslips', body: ['Pick the month and what to make: **Monthly Payslips**, **Service Invoices** or **Experience Letters**. Finished batches show in **Recent Generations**.'] },
      { sel: ['#tabBtnDisbursement'], title: 'Pay salaries', body: ['Pay all salaries in one click through your Payment Account (a second admin approves), or download a bank file and pay from your own net banking.'] },
      { sel: ['[onclick^="openVaultModal"]'], optional: true, title: 'Access Vault', body: ['Every payslip and letter made is kept here.'] }
    ],
    'admin-bank-approvals.html': [
      { sel: ['#approvalsList'], title: 'Bank Verification Queue', body: ['New or changed employee bank accounts are not used until an admin checks them. This stops anyone changing an account to steal a salary.', 'Check the name, bank, account number and IFSC, then **Approve** or **Reject** with a reason.'] },
      { sel: ['#btnRefresh'], title: 'Refresh', body: ['Shows new requests.'] },
      { sel: ['#kylrxMain h2', 'h2'], optional: true, title: 'Bank transfers awaiting approval', body: ['Payments another admin started that need a second person to approve.'] }
    ],
    'admin-bank-transfer.html': [
      { sel: ['#bankTransferForm'], title: 'One payment to one person', body: ['For a single payment, like a reimbursement or a one-time bonus. Pick the type, the person and the amount.'] },
      { sel: ['#recipient'], title: 'Recipient', body: ['Pick the employee. Their approved bank details fill in.'] },
      { sel: ['#submitBtn'], title: 'Initiate Transfer', body: ['Creates the payment and sends it for approval. A second admin approves it on **Bank Verifications** before any money moves.'] },
      { sel: ['#recentTransfers'], title: 'Recent transfers', body: ['What was sent and its status.'] }
    ],
    'admin-payout-account.html': [
      { sel: ['#environment'], title: 'Connect your payout account', body: ['This connects the app to your company’s Cashfree Payouts account so it can send salaries. Pick **Test** first to try things with pretend money.'] },
      { sel: ['#clientId'], title: 'Client ID and Secret', body: ['Copy them from your Cashfree Payouts dashboard. The **Webhook secret** is optional.'] },
      { sel: ['#btnTest'], title: 'Test connection', body: ['Wait for a green success message, then click **Save & connect**.'] },
      { sel: ['#singleAdmin'], optional: true, title: 'Who can approve a payment', body: ['By default the admin who starts a payment cannot approve it; a second admin must. Tick this only if your company has one admin.'] }
    ],
    'payroll-account-views.html': [
      { sel: ['[data-tab="setup"]'], title: 'Payroll rules', body: ['**Payroll Setup** makes reminder rules, like “email everyone 3 days before salary day”. Another person must approve a rule before it works.'] },
      { sel: ['[data-tab="account"]'], title: 'Account View & Masking', body: ['Who can see full bank and PAN numbers.'] },
      { sel: ['[data-tab="safeguards"]'], title: 'Payroll Safeguards', body: ['The AI is never allowed to approve or move money on its own.'] },
      { sel: ['[data-tab="matrix"]'], title: 'Core Roles Matrix', body: ['A table of who can do what.'] }
    ],
    'admin-analysis.html': [
      { sel: ['#kylrxMain h3', 'h3'], title: 'Company analytics', body: ['Headcount, productivity, payroll and retention at a glance, with charts below.'] },
      { sel: ['#btnExportPDF'], title: 'Download', body: ['Save the report as a **PDF** or **CSV**.'] },
      { sel: ['#horizonSlider'], optional: true, title: 'Look ahead', body: ['Slide to see how the numbers may look in the coming months. It is a forecast, not a promise.'] }
    ],
    'admin-hr-console.html': [
      { sel: ['#kylrxMain h2', 'h2'], title: 'Strategic HR Console', body: ['Turnover and talent numbers for the whole company.'] },
      { sel: ['a[href*="admin-settings"]'], optional: true, title: 'Recruitment', body: ['Recruitment data appears here once you connect a recruitment app in **Settings → Integrations**.'] }
    ],
    'operational-dashboard.html': [
      { sel: ['#kpi-row'], title: 'Salary payments at a glance', body: ['How much was paid, how much is settled, and how many problems are open.'] },
      { sel: ['#tab-disbursement'], title: 'Six views', body: ['**Disbursement Summary**, **Batch Report**, **Exceptions** (problems), **Compliance Register**, **Reconciliation** (did the bank pay what we asked) and **Audit Log**.'] },
      { sel: ['[onclick^="exportXlsx"]', '[onclick^="exportCsv"]'], title: 'Download', body: ['Save the view you are looking at as **CSV** or **Excel**.'] }
    ],
    'admin-onboarding-ai.html': [
      { sel: ['#overallCompletion'], title: 'How onboarding is going', body: ['How far your new joiners have got with joining.'] },
      { sel: ['#diagnosticsChecklist'], title: 'AI Action Plan', body: ['Suggested next steps to help new joiners finish. You decide what to do.'] },
      { sel: ['#chatInput'], title: 'Ask the AI', body: ['Ask a question about your onboarding, like “who has not uploaded documents?”. It answers from your live data.'] }
    ],
    'tvc-dashboard.html': [
      { sel: ['.tvc-tab-btn.active', '#monitorPane'], title: 'The office TV screen', body: ['A big-screen view for a TV in the office. It shows who is in, on break or out.'] },
      { sel: ['#btnPunchIn'], title: 'Punch in here too', body: ['People can **Punch In**, take a **Break** and **Punch Out** from this screen.'] },
      { sel: ['#teleSearch'], title: 'Find someone', body: ['Search, or filter by status and department. **Export CSV** downloads the list.'] }
    ],
    'admin-pms.html': [
      { sel: ['#tabBtn-cycles'], title: 'Performance reviews', body: ['Five parts: review cycles, manager reviews, employee tasks, the audit trail and uploaded files.'] },
      { sel: ['#cycleCreateForm'], title: 'Create & Schedule Cycle', body: ['Give the review a name, pick how often it happens and the dates. **Create & Rollout Immediately** starts it now; **Schedule for Later** starts it on the start date.'] },
      { sel: ['#tabBtn-manager'], title: 'Manager Reviews & Approvals', body: ['See how managers rated their teams and approve the results.'] }
    ],
    'admin-policy-center.html': [
      { sel: ['[onclick^="toggleModal(true)"]'], title: 'New Policy', body: ['Write a company rule: title, category, who it is for and the text. Give it a version (like 1.0) and click **Deploy Policy Now**.', 'Everyone it is for must click to say they have read it.'] },
      { sel: ['[onclick^="toggleVersionModal(true)"]'], title: 'Version History', body: ['To change a policy, edit it and give it a new version. Old versions are kept here.'] },
      { sel: ['#btnAutoAssign'], title: 'Who gets it', body: ['Give policies to new joiners automatically, to some departments, or to a legal entity.'] },
      { sel: ['[onclick^="toggleAuditModal(true)"]'], title: 'Acknowledgement Audit', body: ['Who has and has not read each policy.'] }
    ],
    'admin-document-templates.html': [
      { sel: ['[id^="tcard-"]', '#template-grid'], title: 'Template Catalog', body: ['A template is a letter with blanks, like an offer letter that fills in each person’s name and salary. **Preview** shows it.'] },
      { sel: ['[onclick^="openGenerateModal"]'], title: 'Generate Document', body: ['Makes a letter for one person.'] },
      { sel: ['[onclick^="window.location.href=\'bulk-tri"]'], title: 'Many people at once', body: ['**Bulk Trigger & Batch Dispatch** makes letters for many people.'] },
      { sel: ['#tab-generated'], title: 'Generated Archive', body: ['Every letter made is kept here.'] }
    ],
    'admin-message.html': [
      { sel: ['*:has(> #btnAllDept)', '#btnAllDept'], title: 'Who to show', body: ['Show **All**, or only **Managers**, **Staff**, **Admins** or **Teams**.'] },
      { sel: ['#contactSearch'], title: 'Find someone', body: ['Type a name or a department, then click a person or team on the left.'] },
      { sel: ['#messageInput'], title: 'Write your message', body: ['Type here and press **Enter** to send. Type **@** to mention someone.'] },
      { sel: ['#aiCorrectBtn'], title: 'AI Fix', body: ['Tidies the spelling and tone of your message before you send it.'] }
    ],
    'admin-notifications.html': [
      { sel: ['[data-filter="all"]'], title: 'Announcements', body: ['Alerts and announcements sent across the company. Filter by **Critical**, **Managers**, **Employees** or **System**.'] },
      { sel: ['[onclick^="window.openBroadcastModal"]'], title: 'Broadcast Alert', body: ['Send an announcement to everyone, or to some people.'] },
      { sel: ['[onclick^="window.clearAllNotifications"]'], title: 'Clear All Visible Notifications', body: ['Removes the ones you can see. Use it only when you no longer need them.'] }
    ],
    'admin-privacy.html': [
      { sel: ['.pv-tab'], title: 'India’s data law (DPDP)', body: ['People can ask to see, fix or delete their personal data, and the company must record data leaks. This page helps you do that.'] },
      { sel: ['#pvRequests'], title: 'Requests', body: ['Employee requests from their own Privacy page appear here. Open each one and act on it.'] },
      { sel: ['.pv-tab:nth-child(3)', '.pv-tab'], title: 'Breaches', body: ['If data leaks (for example a laptop with employee files is stolen), record it here.'] },
      { sel: ['.pv-tab:nth-child(4)', '.pv-tab'], title: 'Settings', body: ['The grievance officer people contact about privacy, and how many days after exit personal details are erased.'] }
    ],
    'admin-workflow-builder.html': [
      { sel: ['#canvas-wrapper'], title: 'A workflow', body: ['A list of steps something must go through, like a leave request going to the manager, then to HR. Each box is a step.'] },
      { sel: ['#tab-palette-content'], title: 'Add steps', body: ['Click a kind of step to add it: approval, wait, notification and more.'] },
      { sel: ['#btn-validate'], title: 'Validate', body: ['Checks it has no mistakes.'] },
      { sel: ['#btn-test-run'], title: 'Test', body: ['Try it with a pretend employee. Nothing real happens.'] },
      { sel: ['#btn-save'], title: 'Save', body: ['Saves it as a draft.'] },
      { sel: ['#btn-activate'], title: 'Publish / Activate', body: ['Only now does it start working for real. **Rollback** goes back to the last version if something goes wrong.'] }
    ],
    'admin-automation-builder.html': [
      { sel: ['#canvasContainer'], title: '“When this happens, do that”', body: ['An automation, like “when a new employee is added, send a welcome message”. Each card is a step.'] },
      { sel: ['[onclick^="openAiBuildModal"]'], title: 'AI Build', body: ['Describe what you want in plain words, or start from the **Template Library**.'] },
      { sel: ['#btnSimulate'], title: 'Simulate Flow', body: ['Tests it safely.'] },
      { sel: ['[onclick^="deployWorkflow"]'], title: 'Deploy Workflow', body: ['Turns it on.'] }
    ],
    'admin-assignment-matrix.html': [
      { sel: ['#selEntity'], title: 'Six labels per person', body: ['Legal Entity, Business Unit, Employee Type, Location, Department and Grade decide which rules apply to someone (leave, payroll, holidays).'] },
      { sel: ['[onclick^="openImpactSimulatorModal"]'], title: 'Change Simulation & Impact Diff', body: ['To change someone’s type: pick the person, the new type and the day it starts. This shows what will change for them. Read it, then commit the change.'] },
      { sel: ['[onclick^="openAssignmentAi"]'], title: 'Ask AI', body: ['Answers questions about the rules in plain words.'] }
    ],
    'admin-alert-builder.html': [
      { sel: ['[onclick^="openNewRuleModal"]'], title: 'New Alert Monitor', body: ['An alert watches for a problem and tells someone, like “absent 3 days in a row → tell their manager”. Pick what to watch, the number and who gets told, then **Save & Register in Engine**.'] },
      { sel: ['#alertCardsContainer h3', '#alertCardsContainer'], title: 'Ready-made alerts', body: ['Alerts already set up, grouped by area. **Setup Guide** explains each one.'] },
      { sel: ['[onclick^="filterRegistry(\'\')"]'], title: 'Show one area', body: ['Show only attendance, lifecycle, finance and so on.'] }
    ],
    'admin-analytics-builder.html': [
      { sel: ['#stepperBar'], title: 'Make your own chart', body: ['Go step by step: pick the data, the numbers, the filters and the chart type.'] },
      { sel: ['#src-workforce'], title: 'Data Source', body: ['Pick what the chart is about: workforce, attendance, payroll, performance, exits or policy.'] },
      { sel: ['#btn-bar'], title: 'Chart type', body: ['**Bar**, **Line**, **Doughnut** (a ring) or **Table**.'] },
      { sel: ['[onclick^="openSaveModal"]'], title: 'Save Dashboard', body: ['Saves it under **Saved Dashboards**. **Export Chart** downloads it as a picture.'] }
    ],
    'admin-dashboard-builder.html': [
      { sel: ['#hubGrid'], title: 'Department home screens', body: ['Home screens built for a department, with their own colours and tools.'] },
      { sel: ['#createBtn'], title: 'Create New Center', body: ['Goes step by step: department name, tools, look, then review. **Authorize & Deploy Unit** makes it live.'] }
    ],
    'bulk-trigger-dashboard.html': [
      { sel: ['#pane_trigger h3', '#pane_trigger'], title: 'Send to many people at once', body: ['Pick what you are sending: **Invite Employees**, **Alerts**, **Important Updates**, **Messages** or **Custom**.'] },
      { sel: ['#btnLoadFirestoreRecipients'], title: 'Load Your People', body: ['Lists your employees. Remove anyone you don’t want, or **Clear** the list.', 'To invite people, add them in **Smart Onboarding** first. People who already signed in are skipped, so their password is not changed.'] },
      { sel: ['#btnStartBulkTrigger'], title: 'Start Bulk Triggering', body: ['Sends it to everyone in the list after you confirm the number.'] },
      { sel: ['[data-tab="batch_monitor"]'], title: 'Batch Monitor & Retries', body: ['Shows every send and whether it worked. **Safe Retry Failed Items** re-sends only the failed ones.'] }
    ],
    'controls-acceptance-hub.html': [
      { sel: ['[data-tab="controls"]'], title: 'Used once, at the start', body: ['Lists what the platform must do, so your company’s representative can check it.'] },
      { sel: ['[data-tab="signoff"]'], title: 'Sign-off', body: ['Your representative fills in their name, title and date to sign it off.'] }
    ],
    'admin-code-engine.html': [
      { sel: ['#typeSel'], title: 'Make an employee code', body: ['Pick the employee type and click **Generate Code**. Codes follow the format set in **Company setup**.'] },
      { sel: ['#genBtn'], title: 'Generate Code', body: ['Makes the next code. Codes made this session are listed on the right.'] }
    ],
    'admin-settings.html': [
      { sel: ['#general'], title: 'Company-wide settings', body: ['Company name, timezone, language and more. Each tab has its own **Save** button at the bottom.', 'Always click that tab’s **Save** before you move to another tab, or your changes are lost.'] }
    ],
    // ----- HR portal
    'hrms-calendar.html': [
      { sel: ['#daysGrid'], title: 'The holiday and leave calendar', body: ['Company holidays and people’s leave for the month.', 'Click a date to **Declare Holiday**: type the **Holiday Name**, pick the **Holiday Type** and click **Save**. Everyone sees it.'] },
      { sel: ['[onclick^="prevMonth"]', '[onclick^="nextMonth"]'], title: 'Change the month', body: ['The arrows go back or forward a month.'] },
      { sel: ['#holidayListItems', '#panelListTitle'], title: 'Holidays this month', body: ['The holidays in the month you are looking at. Open one and choose **Cancel Holiday** to remove it.'] }
    ],
    'hrms-message.html': [
      { sel: ['*:has(> #btnAllDept)', '#btnAllDept'], title: 'Who to show', body: ['Show **All Depts**, or only **Managers**, **Employees**, **Admins** or **Teams**.'] },
      { sel: ['#contactSearch'], title: 'Find someone', body: ['Type a name or a department to find who you want to write to.'] },
      { sel: ['#chatMessages'], title: 'The conversation', body: ['Pick a person on the left. Your messages with them appear here.'] },
      { sel: ['#messageInput'], title: 'Write your message', body: ['Type here and press **Enter** or click **Send**. Type **@** to mention someone.'] },
      { sel: ['#attachBtn'], title: 'Attach a file', body: ['Sends a document with your message.'] },
      { sel: ['#aiCorrectBtn'], title: 'AI Fix', body: ['Tidies the spelling and grammar of what you typed before you send it.'] }
    ],
    'hrms-notification.html': [
      { sel: ['#kylrxMain h1', 'h1'], title: 'HR notifications', body: ['Things waiting for HR, and updates from across the company, newest first.'] },
      { sel: ['[onclick^="clearAllNotifications"]'], title: 'Clear All Notifications', body: ['Removes every notification from your list. Use it only when you no longer need them.'] }
    ],
    'hrms-settings.html': [
      { sel: ['.settings-nav'], title: 'HR rules for the whole company', body: ['Each tab on the left holds one group of rules. Click a tab to open it.'] },
      { sel: ['#tab-configure-once'], title: 'Approvals', body: ['**Default Approval SLA Window** is how long an approver has before a request moves on, and **SLA Auto-Escalation Target** is who gets it then.', '**Auto-Approval Policy Threshold** lets small requests approve themselves, like leave of 2 days or less.'] },
      { sel: ['[onclick^="switchTab(\'tab-operational\')"]'], title: 'Attendance & Shifts', body: ['Normal working hours (**Standard Shift Start Time** and **End Time**) and the **Punch-in Grace Period**: how late someone can punch in before it counts as late.'] },
      { sel: ['[onclick^="saveOsConfig"]'], title: 'Save Configuration', body: ['Click it when you are done, or your changes are lost.'] }
    ],
    'hrms-workflow-builder.html': [
      { sel: ['#canvas-container'], title: 'Draw an automatic process', body: ['A workflow is a chain of boxes, like “someone joins → send a welcome email → wait 30 days”. This is the drawing.'] },
      { sel: ['#btn-ai-creator'], title: 'AI Flow Creator', body: ['Describe the steps in plain words and click **Generate Workflow Nodes**. The boxes are drawn for you.'] },
      { sel: ['#tab-palette-btn'], title: 'Palette', body: ['The boxes you can drag onto the drawing, like Approval, Email and Wait. **Library** holds your saved workflows.'] },
      { sel: ['#inspector-panel'], title: 'Step Inspector', body: ['Click a box on the drawing to change its settings here.'] },
      { sel: ['#btn-validate'], title: 'Validate', body: ['Checks for mistakes, like a step with nothing after it.'] },
      { sel: ['#btn-test-run'], title: 'Test Simulation', body: ['Runs the workflow with pretend data. Nothing real happens.'] },
      { sel: ['#btn-save'], title: 'Save', body: ['Saves it as a draft. It does nothing until you publish it.'] },
      { sel: ['#btn-activate'], title: 'Publish', body: ['Turns the workflow on for real. Test it first.'] }
    ],
    'statutory-compliance.html': [
      { sel: ['h1'], title: 'Government payments and forms', body: ['PF, ESIC, NPS (pension) and gratuity are handled here. The app makes the files; you still upload them to the government websites yourself.', 'If you are not sure, ask your accountant to sit with you the first time.'] },
      { sel: ['#btnRunValidation'], title: 'Re-scan All Identifiers', body: ['Checks that everyone has their UAN, ESIC number, PAN and so on. Fix missing ones in each person’s profile.'] },
      { sel: ['[onclick^="generatePortalFile(\'PF\')"]'], title: 'Make the filing files', body: ['**Generate File** makes the upload file for each government website. **Export Ledger** downloads the gratuity record.'] },
      { sel: ['#esicAutomationSection h2', '#esicAutomationSection'], title: 'ESIC', body: ['A 7-step pipeline from payroll finalized to payment cleared. **Advance Stage** moves to the next step; **Download .txt** or **.xls** gives the official file.'] },
      { sel: ['#gratuityAutomationSection h2', '#gratuityAutomationSection'], title: 'Gratuity', body: ['Money owed to people who leave after 5 or more years. **Monthly Accrual** sets it aside each month; **Trigger Exit Settlement** pays it when someone leaves.'] },
      { sel: ['#npsAutomationSection h2', '#npsAutomationSection'], title: 'NPS (pension)', body: ['Make the NSDL upload file each month, upload it to NSDL, then record the acknowledgement number.'] },
      { sel: ['#pfAutomationSection h2', '#pfAutomationSection'], title: 'PF (EPFO)', body: ['**Trigger Monthly PF & ECR**, then **Download ECR .txt** and upload it on the EPFO site. Type the TRRN number it gives you in **Ingest TRRN**.'] }
    ],
    // ----- Manager portal
    'manager-notification.html': [
      { sel: ['#kylrxMain h1', 'h1'], title: 'Your notifications', body: ['Updates for you and your team appear on this page, newest first.'] },
      { sel: ['[onclick^="clearAllNotifications"]'], title: 'Clear All Notifications', body: ['Removes every notification from your list. Use it only when you no longer need them.'] }
    ],
    'manager-message.html': [
      { sel: ['*:has(> #btnAllDept)', '#btnAllDept'], title: 'Who to show', body: ['Show **All**, or only **Managers**, **Staff**, **Admins** or **Teams**.'] },
      { sel: ['#contactSearch'], title: 'Find someone', body: ['Type a name or a department to find who you want to write to.'] },
      { sel: ['#contactsContainer'], title: 'People and teams', body: ['Click a person or a team to open your conversation with them.'] },
      { sel: ['#chatMessages'], title: 'The conversation', body: ['Messages from both sides appear here, newest at the bottom.'] },
      { sel: ['#messageInput'], title: 'Write your message', body: ['Type here and press **Enter** to send. Type **@** to mention someone.'] },
      { sel: ['#attachBtn'], title: 'Attach a file', body: ['Adds a file to your message.'] },
      { sel: ['#aiCorrectBtn'], title: 'AI Fix', body: ['Tidies the spelling and tone of what you typed before you send it.'] },
      { sel: ['#clearChatHistoryBtn'], title: 'Clear All', body: ['Deletes this chat history. It cannot be brought back.'] }
    ],
    'manager-workforce.html': [
      { sel: ['*:has(> table)', 'table'], title: 'Who is working now', body: ['**Active Personnel Monitoring** lists your team: each person\u2019s role, whether they are working, and how productive they are today.'] },
      { sel: ['[onclick^="openTeamManager"]'], title: 'Manage Team', body: ['Opens your team list so you can add or remove people.'] },
      { sel: ['button[title="View Analytics"]'], title: 'View Analytics', body: ['Opens charts about your team: how it is spread across roles and places.'] }
    ],
    'manager-attendance.html': [
      { sel: ['#btnPunchAction'], title: 'Punch In / Punch Out', body: ['Starts or stops your own work clock for the day.'] },
      { sel: ['table'], title: 'Your attendance log', body: ['Each row is one day: when you punched in and out, how long you worked, and the status.'] },
      { sel: ['#statusFilter'], title: 'Show only some days', body: ['Pick **Present**, **Absent**, **Short Hours**, **Holiday** or **Leave**. Use the month box next to it to pick a month.'] },
      { sel: ['[onclick^="exportAttendanceCSV"]'], title: 'Export Log (.csv)', body: ['Downloads your attendance as a file you can open in Excel.'] }
    ],
    'manager-calendar.html': [
      { sel: ['#daysGrid'], title: 'The holiday calendar', body: ['Company holidays for the month. Click a holiday to see its details.'] },
      { sel: ['*:has(> [onclick^="jumpToToday"])', '[onclick^="jumpToToday"]'], title: 'Change the month', body: ['Pick a month and year, use the arrows, or click **Today** to come back to this month.'] },
      { sel: ['[onclick^="openActionModal"]'], title: 'Request Time Off', body: ['Ask for your own leave: pick the **Leave Type**, write a reason and click **Submit Leave Request**.', 'Your team\u2019s leave is approved by HR or an admin, not here.'] },
      { sel: ['[onclick^="exportCalendarICS"]'], title: 'Export Calendar (.ics)', body: ['Downloads the holidays as a file. Open it and they are added to your phone, Google Calendar or Outlook.'] }
    ],
    'manager-performance.html': [
      { sel: ['[onclick^="openAssignGoalModal"]'], title: 'Assign Goal to Member', body: ['Give one person a goal or a piece of work: pick the **Team Member**, type the title and what you expect, then **Assign Goal**.'] },
      { sel: ['#pmsReviewsContainer'], title: 'Check work they send back', body: ['Work your team sends appears here. Open a piece of work and **Accept** it, or **Reject** it with feedback so they know what to fix.'] },
      { sel: ['*:has(> [data-filter="under_review"])'], title: 'Sort their work', body: ['Show **Under Review**, **Accepted** or **Needs Rework / Rejected**. The number is how many.'] },
      { sel: ['[onclick^="loadPmsReviewsData"]'], title: 'Refresh Reviews', body: ['Loads the newest work your team has sent.'] },
      { sel: ['[onclick^="window.openCreateGoalModal"]'], title: 'Your own goals', body: ['**+ Create Manager Goal** sets goals for yourself or the team as a whole. **Browse Goal Templates** starts from a ready-made one.'] },
      { sel: ['[onclick^="window.openCreateTemplateModal"]'], title: 'Templates', body: ['Ready-made goals and checklists. Click **+ Create Template** to add your own, then **Save Template**.'] }
    ],
    'manager-assets.html': [
      { sel: ['#tabBtnAssets'], title: 'Company Assets', body: ['The company things you were given, like a laptop. If one is broken or lost, report it on its card.'] },
      { sel: ['#tabBtnGoals'], title: 'Manager Goal Management', body: ['Your team goals. Click this tab to see and update them.'] },
      { sel: ['#btnHeaderCreateGoal'], title: '+ Create Manager Goal', body: ['Starts a new goal.'] }
    ],
    'manager-documents.html': [
      { sel: ['#kylrxMain h1', 'h1'], title: 'Team documents', body: ['Files shared with your team. Download a file with its download button.'] }
    ],
    'manager-policy.html': [
      { sel: ['#myPolicyNav'], title: 'Your policies', body: ['The company rules that apply to you. Click one to read it.'] },
      { sel: ['#myPolicyContent'], title: 'Read it here', body: ['The policy you picked opens here.'] },
      { sel: ['#mpAckBtn'], optional: true, title: 'Say you have read it', body: ['When you have read it, click **I have read this**.'] }
    ],
    'manager-security.html': [
      { sel: ['#manager-security-list'], title: 'Security alerts', body: ['Anything unusual about your team\u2019s sign-ins shows here. \u201cSystem Integrity Normal\u201d means nothing needs you.'] }
    ],
    'manager-console.html': [
      { sel: ['#kylrxMain h1', 'h1'], title: 'HR Console', body: ['Your team in numbers: how many people, how many are active, and who joined in the last 90 days.'] }
    ],
    'manager-analysis.html': [
      { sel: ['*:has(> #deptChart)', '#deptChart'], title: 'Team charts', body: ['How your team is doing: productivity, operations, retention and accuracy, as numbers and charts.'] },
      { sel: ['#horizonSlider'], title: 'Look ahead', body: ['Drag the slider to choose how many months ahead the forecast chart looks.'] }
    ],
    // ----- Employee portal
    'employee-notifications.html': [
      { sel: ['#notificationsFeed'], title: 'Your notifications', body: ['Every update for you lands here: approvals, alerts, new policies and messages. The newest are at the top.'] },
      { sel: ['*:has(> [data-filter="unread"])', '[data-filter="all"]'], title: 'Show only some', body: ['Click **Unread** to see only what you have not opened, **Urgent & Alerts** for urgent ones, or **Policies** and **Messages** for those kinds. **All** shows everything again.'] },
      { sel: ['[onclick^="markAllNotificationsAsRead"]'], title: 'Mark all as read', body: ['When you have seen them, click **Mark all as read**. They stay in the list.'] },
      { sel: ['[onclick^="clearAllNotifications"]'], title: 'Clear all', body: ['**Clear all** removes every notification from your list. Use it only when you no longer need them.'] }
    ],
    'employee-message.html': [
      { sel: ['*:has(> #chan-hr)', '#chan-hr'], title: 'Who to talk to', body: ['Pick a conversation: **HR Support Hub** for questions to HR, **Your manager**, or **General Team** for your whole team.'] },
      { sel: ['#directMsgList'], title: 'Direct messages', optional: true, body: ['Click a person here to write to them directly.'] },
      { sel: ['#chatArea'], title: 'The conversation', body: ['Messages from both sides appear here, newest at the bottom.'] },
      { sel: ['#chatInputText'], title: 'Write your message', body: ['Type here. Press **Enter** or click the arrow to send.'] },
      { sel: ['button[onclick*="chatF"]'], title: 'Attach a file', body: ['Click the paper clip to add a file, for example a doctor\u2019s note.'] },
      { sel: ['#aiToneBtn'], title: 'AI Fix', body: ['Click **AI Fix** to tidy the spelling and tone of what you typed before you send it. You can still change it.'] },
      { sel: ['#sendBtn'], title: 'Send', body: ['Sends your message.'] },
      { sel: ['#clearChatHistoryBtn'], title: 'Clear All', body: ['Deletes this chat history. It cannot be brought back, so use it carefully.'] }
    ],
    'employee-leave.html': [
      { sel: ['.card:has(#paidBalance)'], title: 'How much leave you have', body: ['These boxes show what is left: **Paid Leave**, **Sick Leave**, **Comp Off** (days you earned by working extra) and **Optional / Floating** holidays.'] },
      { sel: ['.card:has(#leaveForm)', '#leaveForm'], title: 'Ask for leave', body: ['1. Choose the **Leave Type**.', '2. Pick the **From** and **To** dates. For one day, pick the same date twice.', '3. Write a short **Reason**, like \u201cFamily wedding\u201d.'] },
      { sel: ['#submitBtn'], title: 'Submit for Approval', body: ['Sends your request to your manager. You will see **Request Submitted**.'] },
      { sel: ['.card:has(table)'], title: 'Request History', body: ['Every request you sent, with its **Status**: waiting, approved or rejected. You also get a notification when it is decided.'] },
      { sel: ['button[onclick^="const id=new URLSearchParams"]'], title: 'Holiday Calendar', body: ['Opens the company\u2019s holidays for the year.'] },
      { sel: ['#btnOpenOptionalHolidayDrawer'], title: 'Floating Holidays', body: ['Optional holidays you can choose. **2/2** means you have 2 left out of 2. Open it and pick one to take it.'] }
    ],
    'employee-attendance-log.html': [
      { sel: ['table'], title: 'Your attendance, day by day', body: ['Each row is one working day: when you punched in and out, how long you worked, and the day\u2019s **Status**.', '**Short Hours** means you worked less than a full day.'] },
      { sel: ['#statusFilter'], title: 'Show only some days', body: ['Pick **Present**, **Absent**, **Holiday** or **Short Hours** to see only those days.'] },
      { sel: ['#monthFilter'], title: 'Pick a month', body: ['Choose a month to see only its days.'] },
      { sel: ['.btn-regularize', 'table'], title: 'Fix a wrong day', body: ['Forgot to punch, or a time is wrong? On that day\u2019s row click **Regularize** (it appears on days marked Absent or Short Hours). Choose what went wrong, type the real times and a reason, and click **Send Request to HR**.', 'When HR approves, the day is corrected.'] }
    ],
    'employee-appraisal.html': [
      { sel: ['#employeeGoalsSection h2', '#employeeGoalsSection'], title: 'Your goals', body: ['Goals are what you plan to achieve this year. Your manager can add goals for you, and you can add your own.'] },
      { sel: ['button[onclick^="window.openCreateEmployeeGoalM"]'], title: 'Make a goal', body: ['Click **+ Create My Goal**. Give it a title, a category and what \u201cdone\u201d looks like, how you will measure it, and the dates. Then click **Create Goal**.'] },
      { sel: ['button[onclick^="window.openEmployeeTemplatePic"]'], title: 'Start from a ready-made goal', body: ['**Browse Templates** shows ready-made goals. Pick one and it fills the form for you.'] },
      { sel: ['*:has(> [data-filter="active"])'], title: 'Find a goal', body: ['Show **All Goals**, **Active**, **Paused**, **Completed** or **Archived**, or search by name.'] },
      { sel: ['.goal-card', '#employeeGoalsContainer [onclick*="Progress"]'], optional: true, title: 'Update a goal', body: ['Open a goal and click **Record Progress** to say how far you are, with a short note.'] },
      { sel: ['button[onclick^="openAddTaskModal"]'], title: 'Log your work', body: ['Click **Log Deliverable / Add Task** to record something you finished, then **Save Deliverable**.'] },
      { sel: ['#q1'], title: 'Your self-appraisal', body: ['At review time, write your achievements, your challenges and what you learned in these boxes.'] },
      { sel: ['*:has(> [onclick^="setRating(\'perfRating\', 1)"])'], title: 'Rate yourself', body: ['Click **1** to **5**: 1 is poor, 5 is excellent.'] },
      { sel: ['button[onclick^="saveDraft"]'], title: 'Save Draft', body: ['Saves what you wrote so you can finish later. Your manager does not see it yet.'] },
      { sel: ['#btnSubmitAppraisal'], title: 'Submit Self-Appraisal', body: ['When you are done, click here. Your manager can then read it.'] }
    ],
    'employee-docs.html': [
      { sel: ['#docGrid'], title: 'Your documents', body: ['Your papers from the company and the ones you added, like your offer letter, ID and certificates. Click one to open or download it.'] },
      { sel: ['#uploadBtn'], title: 'Upload Document', body: ['Click here and pick a file from your computer. When you see **Document Uploaded**, click **Return to Vault**.'] }
    ],
    'employee-assets.html': [
      { sel: ['#assetGrid'], title: 'Your company things', body: ['Everything the company gave you, like a laptop or ID card.'] },
      { sel: ['.btn-report'], optional: true, title: 'Something broken or lost?', body: ['Click **Report an Issue** on that item, describe what happened and click **Submit Report**. The admin is told.'] }
    ],
    'employee-policy.html': [
      { sel: ['#myPolicyNav'], title: 'Your policies', body: ['The company rules that apply to you. Click one to read it.'] },
      { sel: ['#myPolicyContent'], title: 'Read it here', body: ['The policy you picked opens here.'] },
      { sel: ['#mpAckBtn'], optional: true, title: 'Say you have read it', body: ['When you have read it, click **I have read this**. The admin can see who has.'] }
    ],
    'employee-privacy.html': [
      { sel: ['#pvDownload'], title: 'A copy of your data', body: ['Downloads a file with the personal details the company keeps about you.'] },
      { sel: ['#pvType'], title: 'What do you need?', body: ['Choose your request: a summary of your data, a correction, deleting data no longer needed, withdrawing a consent, naming someone to act for you, or a complaint.'] },
      { sel: ['#pvDetails'], title: 'Details', body: ['Explain what you need. For a correction, say which detail is wrong and what it should be.'] },
      { sel: ['#pvForm button.pv-btn', '#pvForm button[type="submit"]'], title: 'Send request', body: ['Sends it to the admin. They must answer within 90 days.'] }
    ],
    'account-password.html': [
      { sel: ['#currentPassword'], optional: true, title: 'Your current password', body: ['Type the password you signed in with. If you were given a temporary one, type that.'] },
      { sel: ['#newPassword'], title: 'Your new password', body: ['At least 8 characters, with at least one letter and one number. Choose something only you know.'] },
      { sel: ['#confirmPassword'], title: 'Type it again', body: ['The same new password again, so a typing mistake does not lock you out.'] },
      { sel: ['#showPasswords'], title: 'Check what you typed', body: ['Tick **Show passwords** to see the letters instead of dots.'] },
      { sel: ['#btnSave'], title: 'Change password', body: ['Click it. You will see **Your password has been changed**. Use the new password from now on.'] }
    ]
  };

  return { HOME, PAGES };
})();
