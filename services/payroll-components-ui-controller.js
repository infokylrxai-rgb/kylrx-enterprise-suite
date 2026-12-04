/**
 * ============================================================================
 * KYLRX.AI ENTERPRISE HRMS - PAYROLL COMPONENTS UI CONTROLLER
 * ============================================================================
 * 
 * Interactive Admin Console Controller for:
 * - Full CRUD management of Payroll Components (PRD Sections 1 & 4)
 * - Grouped Earnings vs Deductions views with filter/search
 * - Interactive statutory & LOP flag toggles with instant Firestore sync
 * - Live formula evaluation and proration preview simulator
 * 
 * @version 1.0.0
 * @author Principal Fintech & Payroll Systems Architect
 */

(function (root, factory) {
    if (typeof define === 'function' && define.amd) {
        define([], factory);
    } else if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.KylrxPayrollComponentsUIController = factory();
        root.payrollComponentsUIController = root.KylrxPayrollComponentsUIController;
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    let _activeOrgId = null;
    let _activeTab = 'ALL'; // 'ALL', 'EARNINGS', 'DEDUCTIONS', 'OTHERS'
    let _searchQuery = '';

    function getService() {
        return window.KylrxPayrollComponentService || window.payrollComponentService || (typeof require !== 'undefined' ? require('../payrollComponentService.js') : null);
    }

    function getCalculationEngine() {
        return window.KylrxPayrollCalculationEngine || window.payrollCalculationEngine || (typeof require !== 'undefined' ? require('../payrollCalculationEngine.js') : null);
    }

    /**
     * Renders the complete Payroll Components Catalog console into target container
     */
    function renderAdminConsole(containerId = 'payrollComponentsConsoleContainer', orgId = null) {
        _activeOrgId = orgId || (typeof window !== 'undefined' && window.getActiveOrgId ? window.getActiveOrgId() : null);
        const container = typeof containerId === 'string' ? document.getElementById(containerId) : containerId;
        if (!container) return;

        const svc = getService();
        if (!svc) {
            container.innerHTML = `<div style="padding: 2rem; color: var(--k-danger-text); font-weight: 600;">Payroll Component Service not loaded.</div>`;
            return;
        }

        const allComponents = svc.listPayrollComponents(_activeOrgId);

        // Filter by tab
        let filtered = allComponents;
        if (_activeTab === 'EARNINGS') {
            filtered = filtered.filter(c => c.componentType === 'Earning');
        } else if (_activeTab === 'DEDUCTIONS') {
            filtered = filtered.filter(c => c.componentType === 'Deduction');
        } else if (_activeTab === 'OTHERS') {
            filtered = filtered.filter(c => c.componentType === 'Reimbursement' || c.componentType === 'Employer_Contribution');
        }

        // Filter by search
        if (_searchQuery) {
            const q = _searchQuery.toLowerCase().trim();
            filtered = filtered.filter(c => 
                (c.componentCode && c.componentCode.toLowerCase().includes(q)) ||
                (c.componentName && c.componentName.toLowerCase().includes(q)) ||
                (c.percentageBasis && c.percentageBasis.toLowerCase().includes(q))
            );
        }

        // Metrics
        const totalCount = allComponents.length;
        const earningsCount = allComponents.filter(c => c.componentType === 'Earning').length;
        const deductionsCount = allComponents.filter(c => c.componentType === 'Deduction').length;
        const statutoryCount = allComponents.filter(c => c.isPfApplicable || c.isEsiApplicable || c.isPtApplicable || c.isTdsApplicable).length;

        container.innerHTML = `
            <div class="payroll-components-console" style="display: flex; flex-direction: column; gap: 1.5rem; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                
                <!-- Action Bar & Header -->
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem;">
                    <div>
                        <h2 style="font-size: 1.5rem; font-weight: 800; color: var(--k-text); margin: 0 0 6px 0; display: flex; align-items: center; gap: 10px;">
                            <span style="display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; background: var(--k-accent-soft); color: var(--k-accent-text); border-radius: 8px;">
                                <i data-lucide="layers" style="width: 20px; height: 20px;"></i>
                            </span>
                            Payroll Components Catalog
                        </h2>
                        <p style="color: var(--k-muted); font-size: 0.9rem; margin: 0;">
                            Configure earnings, statutory deductions, LOP proration flags, and wage bases.
                        </p>
                    </div>
                    <div style="display: flex; gap: 10px; align-items: center;">
                        <button type="button" class="btn" onclick="window.KylrxPayrollComponentsUIController.openSimulatorModal()" style="display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 10px; font-weight: 700; cursor: pointer; border: 1.5px solid var(--k-border); background: var(--k-surface); color: var(--k-text-2); transition: all 0.2s;">
                            <i data-lucide="calculator" style="width: 16px; height: 16px; color: var(--k-accent-text);"></i> Live Formula Simulator
                        </button>
                        <button type="button" class="btn" onclick="window.KylrxPayrollComponentsUIController.openAddComponentModal()" style="display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 10px; font-weight: 700; cursor: pointer; border: none; background: var(--k-accent); color: var(--k-on-accent); box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.25); transition: all 0.2s;">
                            <i data-lucide="plus" style="width: 16px; height: 16px;"></i> Add Component
                        </button>
                    </div>
                </div>

                <!-- KPI Metric Cards -->
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem;">
                    <div style="background: var(--k-surface); border: 1px solid var(--k-border); border-radius: 14px; padding: 1.2rem; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 0.72rem; font-weight: 800; color: var(--k-muted); text-transform: uppercase;">Total Components</span>
                            <span style="background: var(--k-subtle); color: var(--k-text-2); width: 28px; height: 28px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 0.85rem;"><i data-lucide="list"></i></span>
                        </div>
                        <h3 style="font-size: 1.75rem; font-weight: 800; color: var(--k-text); margin: 8px 0 0 0;">${totalCount}</h3>
                        <p style="font-size: 0.75rem; color: var(--k-muted); margin: 4px 0 0 0;">Configured for Organization</p>
                    </div>

                    <div style="background: var(--k-surface); border: 1px solid var(--k-border); border-radius: 14px; padding: 1.2rem; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 0.72rem; font-weight: 800; color: var(--k-success-text); text-transform: uppercase;">Earnings</span>
                            <span style="background: var(--k-success-soft); color: var(--k-success-text); width: 28px; height: 28px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 0.85rem;"><i data-lucide="arrow-down-left"></i></span>
                        </div>
                        <h3 style="font-size: 1.75rem; font-weight: 800; color: var(--k-success-text); margin: 8px 0 0 0;">${earningsCount}</h3>
                        <p style="font-size: 0.75rem; color: var(--k-muted); margin: 4px 0 0 0;">Salary Allowances &amp; Basic</p>
                    </div>

                    <div style="background: var(--k-surface); border: 1px solid var(--k-border); border-radius: 14px; padding: 1.2rem; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 0.72rem; font-weight: 800; color: var(--k-warning-text); text-transform: uppercase;">Deductions</span>
                            <span style="background: var(--k-warning-soft); color: var(--k-warning-text); width: 28px; height: 28px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 0.85rem;"><i data-lucide="arrow-up-right"></i></span>
                        </div>
                        <h3 style="font-size: 1.75rem; font-weight: 800; color: var(--k-warning-text); margin: 8px 0 0 0;">${deductionsCount}</h3>
                        <p style="font-size: 0.75rem; color: var(--k-muted); margin: 4px 0 0 0;">PF, ESI, PT &amp; TDS</p>
                    </div>

                    <div style="background: var(--k-surface); border: 1px solid var(--k-border); border-radius: 14px; padding: 1.2rem; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
                        <div style="display: flex; justify-content: space-between; align-items: center;">
                            <span style="font-size: 0.72rem; font-weight: 800; color: var(--k-violet-text); text-transform: uppercase;">Statutory Linked</span>
                            <span style="background: var(--k-subtle); color: var(--k-violet-text); width: 28px; height: 28px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 0.85rem;"><i data-lucide="shield-check"></i></span>
                        </div>
                        <h3 style="font-size: 1.75rem; font-weight: 800; color: var(--k-violet-text); margin: 8px 0 0 0;">${statutoryCount}</h3>
                        <p style="font-size: 0.75rem; color: var(--k-muted); margin: 4px 0 0 0;">Affects PF/ESI/PT/TDS Bases</p>
                    </div>
                </div>

                <!-- Navigation Tabs & Search Filter -->
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 1rem; border-bottom: 1.5px solid var(--k-border); padding-bottom: 0.75rem;">
                    <div style="display: flex; gap: 8px;">
                        <button type="button" onclick="window.KylrxPayrollComponentsUIController.setTab('ALL')" style="padding: 8px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; cursor: pointer; border: none; background: ${_activeTab === 'ALL' ? 'var(--k-accent)' : 'var(--k-subtle)'}; color: ${_activeTab === 'ALL' ? 'white' : 'var(--k-text-2)'}; transition: all 0.2s;">
                            All Components (${totalCount})
                        </button>
                        <button type="button" onclick="window.KylrxPayrollComponentsUIController.setTab('EARNINGS')" style="padding: 8px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; cursor: pointer; border: none; background: ${_activeTab === 'EARNINGS' ? 'var(--k-success)' : 'var(--k-subtle)'}; color: ${_activeTab === 'EARNINGS' ? 'white' : 'var(--k-text-2)'}; transition: all 0.2s;">
                            Earnings (${earningsCount})
                        </button>
                        <button type="button" onclick="window.KylrxPayrollComponentsUIController.setTab('DEDUCTIONS')" style="padding: 8px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; cursor: pointer; border: none; background: ${_activeTab === 'DEDUCTIONS' ? 'var(--k-warning)' : 'var(--k-subtle)'}; color: ${_activeTab === 'DEDUCTIONS' ? 'white' : 'var(--k-text-2)'}; transition: all 0.2s;">
                            Deductions (${deductionsCount})
                        </button>
                        <button type="button" onclick="window.KylrxPayrollComponentsUIController.setTab('OTHERS')" style="padding: 8px 16px; border-radius: 8px; font-size: 0.85rem; font-weight: 700; cursor: pointer; border: none; background: ${_activeTab === 'OTHERS' ? '#7c3aed' : 'var(--k-subtle)'}; color: ${_activeTab === 'OTHERS' ? 'white' : '#475569'}; transition: all 0.2s;">
                            Employer &amp; Reimb. (${totalCount - (earningsCount + deductionsCount)})
                        </button>
                    </div>

                    <div style="position: relative; width: 280px;">
                        <input type="text" placeholder="Search by code or title..." value="${_searchQuery}" oninput="window.KylrxPayrollComponentsUIController.onSearchChange(this.value)" style="width: 100%; box-sizing: border-box; padding: 8px 12px 8px 34px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem; outline: none;">
                        <span style="position: absolute; left: 10px; top: 9px; color: var(--k-muted);"><i data-lucide="search" style="width: 16px; height: 16px;"></i></span>
                    </div>
                </div>

                <!-- Grouped Components Table -->
                <div style="background: var(--k-surface); border: 1px solid var(--k-border); border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.03);">
                    <div style="overflow-x: auto;">
                        <table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 0.85rem;">
                            <thead>
                                <tr style="background: var(--k-subtle); border-bottom: 1.5px solid var(--k-border); color: var(--k-text-2); font-weight: 700; text-transform: uppercase; font-size: 0.72rem; letter-spacing: 0.05em;">
                                    <th style="padding: 12px 16px;">Component</th>
                                    <th style="padding: 12px 12px;">Type</th>
                                    <th style="padding: 12px 12px;">Calculation</th>
                                    <th style="padding: 12px 12px;">Basis / Value</th>
                                    <th style="padding: 12px 10px; text-align: center;">Taxable</th>
                                    <th style="padding: 12px 10px; text-align: center;">PF</th>
                                    <th style="padding: 12px 10px; text-align: center;">ESI</th>
                                    <th style="padding: 12px 10px; text-align: center;">PT</th>
                                    <th style="padding: 12px 10px; text-align: center;">TDS</th>
                                    <th style="padding: 12px 10px; text-align: center;">LOP Prorate</th>
                                    <th style="padding: 12px 10px; text-align: center;">Status</th>
                                    <th style="padding: 12px 16px; text-align: right;">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${filtered.length === 0 ? `
                                    <tr>
                                        <td colspan="12" style="text-align: center; padding: 2.5rem; color: var(--k-muted);">
                                            No payroll components match your filter criteria.
                                        </td>
                                    </tr>
                                ` : filtered.map(c => renderComponentRow(c)).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>

            </div>
        `;

        // Re-initialize Lucide icons if available in browser
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    /**
     * Renders a single component table row with interactive toggles
     */
    function renderComponentRow(c) {
        const typeBadge = {
            'Earning': 'background: var(--k-success-soft); color: var(--k-success-text); border: 1px solid var(--k-success-border);',
            'Deduction': 'background: var(--k-warning-soft); color: var(--k-warning-text); border: 1px solid var(--k-warning-border);',
            'Reimbursement': 'background: var(--k-info-soft); color: var(--k-info-text); border: 1px solid var(--k-info-border);',
            'Employer_Contribution': 'background: var(--k-violet-soft); color: var(--k-violet-text); border: 1px solid var(--k-violet-border);'
        }[c.componentType] || 'background: var(--k-subtle); color: var(--k-text-2);';

        const basisDisplay = c.calculationMethod === 'Percentage'
            ? `<span style="font-weight: 700; color: var(--k-text);">${c.defaultValueOrPercentage}%</span> <span style="font-size: 0.72rem; color: var(--k-muted); background: var(--k-subtle); padding: 2px 6px; border-radius: 4px;">of ${c.percentageBasis || 'BASIC'}</span>`
            : (c.defaultValueOrPercentage ? `₹${Number(c.defaultValueOrPercentage).toLocaleString('en-IN')}` : '-');

        return `
            <tr style="border-bottom: 1px solid var(--k-border); transition: background 0.15s;" onmouseover="this.style.background='var(--k-subtle)'" onmouseout="this.style.background='white'">
                <td style="padding: 12px 16px;">
                    <div style="font-weight: 700; color: var(--k-text);">${c.componentName}</div>
                    <div style="font-size: 0.72rem; color: var(--k-muted); font-family: monospace;">${c.componentCode}</div>
                </td>
                <td style="padding: 12px 12px;">
                    <span style="display: inline-block; padding: 3px 8px; border-radius: 6px; font-size: 0.72rem; font-weight: 700; ${typeBadge}">
                        ${c.componentType}
                    </span>
                </td>
                <td style="padding: 12px 12px; color: var(--k-text-2); font-size: 0.8rem;">
                    ${c.calculationMethod}
                </td>
                <td style="padding: 12px 12px;">
                    ${basisDisplay}
                </td>

                <!-- Interactive Flag Toggles -->
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isTaxable', c.isTaxable)}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isPfApplicable', c.isPfApplicable)}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isEsiApplicable', c.isEsiApplicable)}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isPtApplicable', c.isPtApplicable)}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isTdsApplicable', c.isTdsApplicable)}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'prorateOnLop', c.prorateOnLop, '#2563eb')}
                </td>
                <td style="padding: 12px 10px; text-align: center;">
                    ${renderFlagToggle(c.componentCode, 'isActive', c.isActive, '#16a34a')}
                </td>

                <td style="padding: 12px 16px; text-align: right; white-space: nowrap;">
                    <button type="button" onclick="window.KylrxPayrollComponentsUIController.openSimulatorModal('${c.componentCode}')" title="Test Live Formula" style="background: none; border: none; cursor: pointer; color: var(--k-accent-text); padding: 4px 6px; border-radius: 6px;">
                        <i data-lucide="play-circle" style="width: 16px; height: 16px;"></i>
                    </button>
                    <button type="button" onclick="window.KylrxPayrollComponentsUIController.openEditComponentModal('${c.componentCode}')" title="Edit Component" style="background: none; border: none; cursor: pointer; color: var(--k-text-2); padding: 4px 6px; border-radius: 6px;">
                        <i data-lucide="edit-3" style="width: 16px; height: 16px;"></i>
                    </button>
                    <button type="button" onclick="window.KylrxPayrollComponentsUIController.deleteComponentPrompt('${c.componentCode}')" title="Delete Component" style="background: none; border: none; cursor: pointer; color: var(--k-danger-text); padding: 4px 6px; border-radius: 6px;">
                        <i data-lucide="trash-2" style="width: 16px; height: 16px;"></i>
                    </button>
                </td>
            </tr>
        `;
    }

    /**
     * Renders a clickable micro-toggle pill
     */
    function renderFlagToggle(code, field, isTrue, activeColor = 'var(--k-success-text)') {
        const bg = isTrue ? activeColor : '#e2e8f0';
        const textColor = isTrue ? 'white' : 'var(--k-muted)';
        const label = isTrue ? 'Yes' : 'No';

        return `
            <button type="button" 
                onclick="window.KylrxPayrollComponentsUIController.toggleFlag('${code}', '${field}')" 
                style="padding: 3px 8px; border-radius: 12px; font-size: 0.7rem; font-weight: 700; cursor: pointer; border: none; background: ${bg}; color: ${textColor}; transition: all 0.2s;"
                title="Toggle ${field}">
                ${label}
            </button>
        `;
    }

    /**
     * Toggles a boolean flag and saves immediately
     */
    async function toggleFlag(componentCode, field) {
        const svc = getService();
        if (!svc) return;

        const comp = svc.getPayrollComponent(componentCode, _activeOrgId);
        if (!comp) return;

        comp[field] = !comp[field];
        comp.updatedAt = new Date().toISOString();

        await svc.savePayrollComponent(comp, _activeOrgId);
        renderAdminConsole('payrollComponentsConsoleContainer', _activeOrgId);
        showToast(`Updated ${comp.componentName} (${field} = ${comp[field] ? 'Yes' : 'No'})`);
    }

    function setTab(tab) {
        _activeTab = tab;
        renderAdminConsole('payrollComponentsConsoleContainer', _activeOrgId);
    }

    function onSearchChange(val) {
        _searchQuery = val;
        renderAdminConsole('payrollComponentsConsoleContainer', _activeOrgId);
    }

    /**
     * Live Formula & LOP Simulator Modal
     */
    function openSimulatorModal(targetCode = 'HRA') {
        const svc = getService();
        const allComps = svc ? svc.listPayrollComponents(_activeOrgId) : [];
        let modal = document.getElementById('payrollSimulatorModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'payrollSimulatorModal';
            document.body.appendChild(modal);
        }

        modal.innerHTML = `
            <div style="position: fixed; inset: 0; background: rgba(15, 23, 42, 0.6); display: flex; align-items: center; justify-content: center; z-index: 9999; padding: 1rem; backdrop-filter: blur(4px);">
                <div style="background: var(--k-surface); border-radius: 18px; max-width: 600px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1); overflow: hidden; display: flex; flex-direction: column;">
                    
                    <div style="padding: 1.25rem 1.5rem; border-bottom: 1.5px solid var(--k-border); display: flex; justify-content: space-between; align-items: center;">
                        <h3 style="margin: 0; font-size: 1.2rem; font-weight: 800; color: var(--k-text); display: flex; align-items: center; gap: 8px;">
                            <i data-lucide="calculator" style="color: var(--k-accent-text);"></i> Live Formula &amp; LOP Simulator
                        </h3>
                        <button type="button" onclick="document.getElementById('payrollSimulatorModal').innerHTML=''" style="background: none; border: none; font-size: 1.25rem; cursor: pointer; color: var(--k-muted);">&times;</button>
                    </div>

                    <div style="padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem;">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Target Component</label>
                                <select id="simTargetComp" onchange="window.KylrxPayrollComponentsUIController.evaluateSimulator()" style="width: 100%; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                                    ${allComps.map(c => `<option value="${c.componentCode}" ${c.componentCode === targetCode ? 'selected' : ''}>${c.componentName} (${c.componentCode})</option>`).join('')}
                                </select>
                            </div>
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Base Amount (BASIC)</label>
                                <input type="number" id="simBaseAmt" value="50000" oninput="window.KylrxPayrollComponentsUIController.evaluateSimulator()" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Calendar Days</label>
                                <input type="number" id="simCalendarDays" value="30" oninput="window.KylrxPayrollComponentsUIController.evaluateSimulator()" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                            </div>
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Loss of Pay (LOP) Days</label>
                                <input type="number" id="simLopDays" value="3" oninput="window.KylrxPayrollComponentsUIController.evaluateSimulator()" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                            </div>
                        </div>

                        <!-- Live Evaluation Card -->
                        <div id="simResultsCard" style="background: var(--k-subtle); border: 1.5px solid var(--k-border); border-radius: 12px; padding: 1.25rem;">
                            <!-- Populated dynamically by evaluateSimulator() -->
                        </div>
                    </div>

                    <div style="padding: 1rem 1.5rem; background: var(--k-subtle); border-top: 1.5px solid var(--k-border); display: flex; justify-content: flex-end;">
                        <button type="button" onclick="document.getElementById('payrollSimulatorModal').innerHTML=''" style="padding: 8px 18px; border-radius: 8px; border: 1.5px solid var(--k-border); background: var(--k-surface); color: var(--k-text-2); font-weight: 700; cursor: pointer;">Close</button>
                    </div>

                </div>
            </div>
        `;

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }

        evaluateSimulator();
    }

    /**
     * Performs dynamic live calculation inside the simulator modal
     */
    function evaluateSimulator() {
        const targetCode = (document.getElementById('simTargetComp')?.value || 'HRA').toUpperCase();
        const baseAmt = Number(document.getElementById('simBaseAmt')?.value) || 0;
        const calendarDays = Number(document.getElementById('simCalendarDays')?.value) || 30;
        const lopDays = Number(document.getElementById('simLopDays')?.value) || 0;

        const svc = getService();
        const comp = svc ? svc.getPayrollComponent(targetCode, _activeOrgId) : null;
        const resultsEl = document.getElementById('simResultsCard');
        if (!comp || !resultsEl) return;

        // Calculate scheduled amount
        let scheduledAmount = 0;
        if (comp.calculationMethod === 'Percentage') {
            scheduledAmount = Math.round(((Number(comp.defaultValueOrPercentage || 0) / 100) * baseAmt) * 100) / 100;
        } else {
            scheduledAmount = Number(comp.defaultValueOrPercentage || baseAmt);
        }

        // LOP factor
        const paidDays = Math.max(0, calendarDays - lopDays);
        const prorationFactor = calendarDays > 0 ? (paidDays / calendarDays) : 1.0;
        const earnedAmount = comp.prorateOnLop 
            ? Math.round(scheduledAmount * prorationFactor * 100) / 100
            : scheduledAmount;

        resultsEl.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem;">
                <span style="font-size: 0.85rem; font-weight: 800; color: var(--k-text);">${comp.componentName} (${comp.componentCode})</span>
                <span style="font-size: 0.72rem; padding: 2px 8px; border-radius: 6px; background: ${comp.prorateOnLop ? 'var(--k-accent-soft)' : 'var(--k-subtle)'}; color: ${comp.prorateOnLop ? 'var(--k-accent-text)' : 'var(--k-muted)'}; font-weight: 700;">
                    ${comp.prorateOnLop ? 'LOP Prorated' : 'Fixed Component'}
                </span>
            </div>

            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.75rem; text-align: center; margin-bottom: 0.75rem;">
                <div style="background: var(--k-surface); padding: 8px; border-radius: 8px; border: 1px solid var(--k-border);">
                    <div style="font-size: 0.7rem; color: var(--k-muted); font-weight: 700;">Scheduled Full Value</div>
                    <div style="font-size: 1.1rem; font-weight: 800; color: var(--k-text);">₹${scheduledAmount.toLocaleString('en-IN')}</div>
                </div>
                <div style="background: var(--k-surface); padding: 8px; border-radius: 8px; border: 1px solid var(--k-border);">
                    <div style="font-size: 0.7rem; color: var(--k-muted); font-weight: 700;">Proration Factor</div>
                    <div style="font-size: 1.1rem; font-weight: 800; color: var(--k-accent-text);">${Math.round(prorationFactor * 10000) / 10000}</div>
                    <div style="font-size: 0.65rem; color: var(--k-muted);">${paidDays}/${calendarDays} Days</div>
                </div>
                <div style="background: var(--k-surface); padding: 8px; border-radius: 8px; border: 1px solid var(--k-border);">
                    <div style="font-size: 0.7rem; color: var(--k-success-text); font-weight: 700;">Earned Pay Amount</div>
                    <div style="font-size: 1.1rem; font-weight: 800; color: var(--k-success-text);">₹${earnedAmount.toLocaleString('en-IN')}</div>
                </div>
            </div>

            <div style="font-size: 0.72rem; color: var(--k-muted); border-top: 1px solid var(--k-border); padding-top: 8px; display: flex; justify-content: space-between;">
                <span>Statutory Impact:</span>
                <span>
                    PF: <b>${comp.isPfApplicable ? 'Included' : 'Excluded'}</b> |
                    ESI: <b>${comp.isEsiApplicable ? 'Included' : 'Excluded'}</b> |
                    PT: <b>${comp.isPtApplicable ? 'Included' : 'Excluded'}</b> |
                    Taxable: <b>${comp.isTaxable ? 'Yes' : 'No'}</b>
                </span>
            </div>
        `;
    }

    /**
     * Add Component Modal
     */
    function openAddComponentModal() {
        openEditComponentModal(null);
    }

    /**
     * Edit Component Modal
     */
    function openEditComponentModal(componentCode = null) {
        const svc = getService();
        const existing = componentCode && svc ? svc.getPayrollComponent(componentCode, _activeOrgId) : null;

        let modal = document.getElementById('payrollEditModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'payrollEditModal';
            document.body.appendChild(modal);
        }

        const isEdit = Boolean(existing);
        const data = existing || {
            componentCode: '',
            componentName: '',
            componentType: 'Earning',
            calculationMethod: 'Flat_Amount',
            defaultValueOrPercentage: 0,
            percentageBasis: 'BASIC',
            isTaxable: true,
            isPfApplicable: false,
            isEsiApplicable: true,
            isPtApplicable: true,
            isTdsApplicable: true,
            prorateOnLop: true,
            isActive: true
        };

        modal.innerHTML = `
            <div style="position: fixed; inset: 0; background: rgba(15, 23, 42, 0.6); display: flex; align-items: center; justify-content: center; z-index: 9999; padding: 1rem; backdrop-filter: blur(4px);">
                <div style="background: var(--k-surface); border-radius: 18px; max-width: 650px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.1); overflow: hidden; display: flex; flex-direction: column; max-height: 90vh;">
                    
                    <div style="padding: 1.25rem 1.5rem; border-bottom: 1.5px solid var(--k-border); display: flex; justify-content: space-between; align-items: center;">
                        <h3 style="margin: 0; font-size: 1.2rem; font-weight: 800; color: var(--k-text);">
                            ${isEdit ? `Edit Component: ${data.componentName}` : 'Add New Payroll Component'}
                        </h3>
                        <button type="button" onclick="document.getElementById('payrollEditModal').innerHTML=''" style="background: none; border: none; font-size: 1.25rem; cursor: pointer; color: var(--k-muted);">&times;</button>
                    </div>

                    <form id="payrollComponentForm" onsubmit="window.KylrxPayrollComponentsUIController.saveComponentFromForm(event, ${isEdit})" style="padding: 1.5rem; overflow-y: auto; display: flex; flex-direction: column; gap: 1rem;">
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Component Code *</label>
                                <input type="text" id="formCompCode" value="${data.componentCode}" ${isEdit ? 'readonly style="background: var(--k-subtle);"' : ''} required placeholder="e.g. HRA, BASIC, MED_ALLOW" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem; text-transform: uppercase;">
                            </div>
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Component Title *</label>
                                <input type="text" id="formCompName" value="${data.componentName}" required placeholder="e.g. House Rent Allowance" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Component Type *</label>
                                <select id="formCompType" style="width: 100%; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                                    <option value="Earning" ${data.componentType === 'Earning' ? 'selected' : ''}>Earning</option>
                                    <option value="Deduction" ${data.componentType === 'Deduction' ? 'selected' : ''}>Deduction</option>
                                    <option value="Reimbursement" ${data.componentType === 'Reimbursement' ? 'selected' : ''}>Reimbursement</option>
                                    <option value="Employer_Contribution" ${data.componentType === 'Employer_Contribution' ? 'selected' : ''}>Employer Contribution</option>
                                </select>
                            </div>
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Calculation Method *</label>
                                <select id="formCalcMethod" style="width: 100%; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                                    <option value="Flat_Amount" ${data.calculationMethod === 'Flat_Amount' ? 'selected' : ''}>Flat Amount</option>
                                    <option value="Percentage" ${data.calculationMethod === 'Percentage' ? 'selected' : ''}>Percentage</option>
                                    <option value="Formula" ${data.calculationMethod === 'Formula' ? 'selected' : ''}>Formula</option>
                                    <option value="Slab" ${data.calculationMethod === 'Slab' ? 'selected' : ''}>Slab</option>
                                </select>
                            </div>
                        </div>

                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Value or Percentage</label>
                                <input type="number" step="0.01" id="formValPct" value="${data.defaultValueOrPercentage || 0}" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem;">
                            </div>
                            <div>
                                <label style="display: block; font-size: 0.78rem; font-weight: 700; color: var(--k-text-2); margin-bottom: 4px;">Percentage Basis (if percentage)</label>
                                <input type="text" id="formPctBasis" value="${data.percentageBasis || ''}" placeholder="e.g. BASIC, GROSS, CTC" style="width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1.5px solid var(--k-border); border-radius: 8px; font-size: 0.85rem; text-transform: uppercase;">
                            </div>
                        </div>

                        <!-- Statutory Flags & Toggles Grid -->
                        <div style="background: var(--k-subtle); border: 1.5px solid var(--k-border); border-radius: 12px; padding: 1rem; display: flex; flex-direction: column; gap: 0.75rem;">
                            <span style="font-size: 0.75rem; font-weight: 800; color: var(--k-text-2); text-transform: uppercase;">Statutory &amp; Calculation Flags</span>
                            
                            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.75rem;">
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer;">
                                    <input type="checkbox" id="formTaxable" ${data.isTaxable ? 'checked' : ''}> Taxable
                                </label>
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer;">
                                    <input type="checkbox" id="formPf" ${data.isPfApplicable ? 'checked' : ''}> PF Applicable
                                </label>
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer;">
                                    <input type="checkbox" id="formEsi" ${data.isEsiApplicable ? 'checked' : ''}> ESI Applicable
                                </label>
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer;">
                                    <input type="checkbox" id="formPt" ${data.isPtApplicable ? 'checked' : ''}> PT Applicable
                                </label>
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer;">
                                    <input type="checkbox" id="formTds" ${data.isTdsApplicable ? 'checked' : ''}> TDS Applicable
                                </label>
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer; color: var(--k-accent-text); font-weight: 700;">
                                    <input type="checkbox" id="formLop" ${data.prorateOnLop ? 'checked' : ''}> Prorate On LOP
                                </label>
                            </div>

                            <div style="border-top: 1px solid var(--k-border); padding-top: 8px;">
                                <label style="display: flex; align-items: center; gap: 8px; font-size: 0.8rem; cursor: pointer; color: var(--k-success-text); font-weight: 700;">
                                    <input type="checkbox" id="formActive" ${data.isActive ? 'checked' : ''}> Active Status
                                </label>
                            </div>
                        </div>

                        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 0.5rem;">
                            <button type="button" onclick="document.getElementById('payrollEditModal').innerHTML=''" style="padding: 10px 18px; border-radius: 8px; border: 1.5px solid var(--k-border); background: var(--k-surface); color: var(--k-text-2); font-weight: 700; cursor: pointer;">Cancel</button>
                            <button type="submit" style="padding: 10px 22px; border-radius: 8px; border: none; background: var(--k-accent); color: var(--k-on-accent); font-weight: 700; cursor: pointer;">Save Component</button>
                        </div>
                    </form>

                </div>
            </div>
        `;
    }

    /**
     * Handles saving from the modal form
     */
    async function saveComponentFromForm(e, isEdit) {
        e.preventDefault();
        const svc = getService();
        if (!svc) return;

        const compCode = (document.getElementById('formCompCode')?.value || '').trim().toUpperCase();
        const compName = (document.getElementById('formCompName')?.value || '').trim();
        const compType = document.getElementById('formCompType')?.value || 'Earning';
        const calcMethod = document.getElementById('formCalcMethod')?.value || 'Flat_Amount';
        const valPct = Number(document.getElementById('formValPct')?.value) || 0;
        const pctBasis = (document.getElementById('formPctBasis')?.value || '').trim().toUpperCase() || null;

        const isTaxable = document.getElementById('formTaxable')?.checked || false;
        const isPf = document.getElementById('formPf')?.checked || false;
        const isEsi = document.getElementById('formEsi')?.checked || false;
        const isPt = document.getElementById('formPt')?.checked || false;
        const isTds = document.getElementById('formTds')?.checked || false;
        const prorateOnLop = document.getElementById('formLop')?.checked || false;
        const isActive = document.getElementById('formActive')?.checked || false;

        if (calcMethod === 'Percentage' && !pctBasis) {
            alert('Please specify a Percentage Basis (e.g. BASIC, GROSS, CTC) when Calculation Method is Percentage.');
            return;
        }

        const componentRecord = {
            componentCode: compCode,
            componentName: compName,
            componentType: compType,
            calculationMethod: calcMethod,
            defaultValueOrPercentage: valPct,
            percentageBasis: pctBasis,
            isTaxable,
            isPfApplicable: isPf,
            isEsiApplicable: isEsi,
            isPtApplicable: isPt,
            isTdsApplicable: isTds,
            prorateOnLop,
            isActive,
            updatedAt: new Date().toISOString()
        };

        await svc.savePayrollComponent(componentRecord, _activeOrgId);
        document.getElementById('payrollEditModal').innerHTML = '';
        renderAdminConsole('payrollComponentsConsoleContainer', _activeOrgId);
        showToast(`Saved component ${compName} (${compCode})`);
    }

    /**
     * Delete confirmation prompt
     */
    async function deleteComponentPrompt(componentCode) {
        if (!confirm(`Are you sure you want to delete component "${componentCode}"? This action cannot be undone.`)) {
            return;
        }

        const svc = getService();
        if (!svc) return;

        await svc.deletePayrollComponent(componentCode, _activeOrgId);
        renderAdminConsole('payrollComponentsConsoleContainer', _activeOrgId);
        showToast(`Deleted component ${componentCode}`);
    }

    /**
     * Minimal toast notification
     */
    function showToast(message) {
        let toast = document.getElementById('payrollUiToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'payrollUiToast';
            toast.style.cssText = 'position: fixed; bottom: 24px; right: 24px; background: #0f172a; color: white; padding: 12px 20px; border-radius: 10px; font-size: 0.85rem; font-weight: 600; box-shadow: 0 10px 15px -3px rgba(0,0,0,0.1); z-index: 10000; transition: opacity 0.3s; opacity: 0; pointer-events: none;';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.style.opacity = '1';
        setTimeout(() => {
            toast.style.opacity = '0';
        }, 3000);
    }

    return {
        renderAdminConsole,
        renderComponentRow,
        renderFlagToggle,
        toggleFlag,
        setTab,
        onSearchChange,
        openSimulatorModal,
        evaluateSimulator,
        openAddComponentModal,
        openEditComponentModal,
        saveComponentFromForm,
        deleteComponentPrompt,
        showToast
    };
}));
