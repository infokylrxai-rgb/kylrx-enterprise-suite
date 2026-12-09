/**
 * ============================================================================
 * KYLRX.AI ENTERPRISE HRMS - ADMIN PAYROLL CONSOLE CLIENT
 * ============================================================================
 * Strictly Adhering to PRD Section 4:
 * Document generation and register exports. This file does not pay anyone: salaries are
 * paid from the company's net banking and marked paid on the Pay salaries tab.
 *
 * Integrated with:
 *  - feedbackService.js (Toasts, Skeletons, Inline Errors, Progress Bar)
 *  - /api/payroll/documents/* (Document generation, Excel/PDF exports)
 * ============================================================================
 */

class AdminPayrollConsole {
  constructor() {
    this.currentPeriod = 'September 2026';
    this.currentUser = { id: 'ADM_SUPER_001', name: 'Super Admin', role: 'admin' };
    this.payrollRecords = [];

    this.init();
  }

  init() {
    console.log('[PAYROLL_CONSOLE] Initializing decoupled Admin Payroll Console...');
    this.bindEvents();
  }

  bindEvents() {
    // 1. Generate Documents Action
    const genDocBtn = document.getElementById('btnGenerateDocuments');
    if (genDocBtn) {
      genDocBtn.addEventListener('click', () => this.handleGenerateDocuments());
    }

    // 3. Export Excel Action
    const exportExcelBtn = document.getElementById('btnExportRegisterExcel');
    if (exportExcelBtn) {
      exportExcelBtn.addEventListener('click', () => this.handleExportExcel());
    }

    // 4. Export PDF Action
    const exportPdfBtn = document.getElementById('btnExportRegisterPdf');
    if (exportPdfBtn) {
      exportPdfBtn.addEventListener('click', () => this.handleExportPdf());
    }
  }

  /**
   * ACTION 1: Generate Payroll Documents
   * Completely independent of banking and payout disbursement.
   */
  async handleGenerateDocuments() {
    const period = this.currentPeriod;
    this.notify('info', `Generating monthly payslips and tax vouchers for ${period}...`);

    if (window.feedbackService) {
      window.feedbackService.showProgressBar();
      window.feedbackService.showLoadingSkeleton('#disbTableBody', 'table', { rows: 5, columns: 8 });
    }

    try {
      const response = await fetch('/api/payroll/documents/generate-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          adminId: this.currentUser.id
        })
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate payroll documents.');
      }

      this.notify('success', `Generated ${data.count} documents successfully. Documents vaulted and encrypted.`);
      this.refreshLedgerTable();
    } catch (err) {
      console.error('[PAYROLL_CONSOLE] Document generation error:', err);
      this.notify('error', `Document generation failed: ${err.message}`);
    } finally {
      if (window.feedbackService) {
        window.feedbackService.hideProgressBar();
      }
    }
  }

  /**
   * ACTION 3: Export Customer-Templated Excel Register
   */
  async handleExportExcel() {
    this.notify('info', 'Generating customer-templated Excel register (.xlsx)...');
    try {
      const res = await fetch('/api/payroll/documents/export-register-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period: this.currentPeriod,
          records: this.payrollRecords
        })
      });

      if (!res.ok) throw new Error('Excel generation failed on server.');

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Monthly_Payroll_Register_${this.currentPeriod.replace(/\s+/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      this.notify('success', 'Payroll Register Excel downloaded successfully.');
    } catch (err) {
      this.notify('error', `Excel export failed: ${err.message}`);
    }
  }

  /**
   * ACTION 4: Export Customer-Templated PDF Document
   */
  async handleExportPdf(employeeDoc) {
    this.notify('info', 'Generating official payslip PDF (.pdf)...');
    try {
      const docPayload = employeeDoc || {
        employeeCode: 'EMP0001',
        employeeName: 'Prakash Padukone',
        department: 'Operations',
        period: this.currentPeriod,
        financials: {
          periodDays: 30,
          lopDays: 0,
          paidDays: 30,
          earnings: { basic: 22500, hra: 11250, specialAllowance: 16250, grossEarnings: 50000 },
          deductions: { providentFund: 1800, esic: 0, professionalTax: 200, tds: 833, totalDeductions: 2833 },
          netPayable: 47167
        }
      };

      const res = await fetch('/api/payroll/documents/export-register-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeDoc: docPayload })
      });

      if (!res.ok) throw new Error('PDF generation failed on server.');

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Payslip_${docPayload.employeeCode}_${this.currentPeriod.replace(/\s+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      this.notify('success', 'Payslip PDF downloaded successfully.');
    } catch (err) {
      this.notify('error', `PDF export failed: ${err.message}`);
    }
  }

  /**
   * Helper: Shows non-blocking toasts via feedbackService.js or fallback
   */
  notify(type, message) {
    if (window.feedbackService && typeof window.feedbackService[type] === 'function') {
      window.feedbackService[type](message);
    } else if (typeof window.showToast === 'function') {
      window.showToast(message, type === 'error');
    } else {
      console.log(`[${type.toUpperCase()}] ${message}`);
    }
  }

  refreshLedgerTable() {
    console.log('[PAYROLL_CONSOLE] Refreshing ledger table...');
  }
}

// Attach to window
if (typeof window !== 'undefined') {
  window.AdminPayrollConsole = AdminPayrollConsole;
  window.adminPayrollConsole = new AdminPayrollConsole();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AdminPayrollConsole };
}
