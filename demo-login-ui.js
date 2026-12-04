/**
 * Demo sign-in UI (the 1-click demo bar, the "Demo Roles" button and the demo roles modal).
 * Loaded by demo-login.js ONLY when GET /api/public-config says demo mode is on, so a normal install
 * ships no demo markup in its pages. It contains no accounts and no passwords: each choice asks the server
 * (POST /api/auth/demo-login { role }) for a session in the demo organization.
 */
export const DEMO_BAR_HTML = `          <!-- One-Click Role Credentials Bar -->
          <div style="margin-bottom: 1.25rem; background: var(--k-subtle); border: 1.5px dashed var(--k-border); border-radius: 14px; padding: 12px 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <span style="font-size: 0.72rem; font-weight: 700; color: var(--k-text-2); text-transform: uppercase; letter-spacing: 0.5px;">⚡ 1-Click Demo Login:</span>
              <span style="font-size: 0.7rem; color: var(--k-success-text); font-weight: 700;">● Ready</span>
            </div>
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;">
              <button type="button" id="btnQuickSuperAdmin" style="padding: 8px 4px; background: var(--k-accent-soft); border: 1.5px solid var(--k-accent-border); color: var(--k-accent-text); border-radius: 10px; font-size: 0.72rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px; transition: 0.2s;" onmouseover="this.style.background='var(--k-info-soft)'" onmouseout="this.style.background='var(--k-info-soft)'">
                <i data-lucide="shield" style="width:13px; height:13px;"></i> Admin
              </button>
              <button type="button" id="btnQuickHrAdmin" style="padding: 8px 4px; background: var(--k-success-soft); border: 1.5px solid var(--k-success-border); color: var(--k-success-text); border-radius: 10px; font-size: 0.72rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px; transition: 0.2s;" onmouseover="this.style.background='var(--k-success-soft)'" onmouseout="this.style.background='var(--k-success-soft)'">
                <i data-lucide="users" style="width:13px; height:13px;"></i> HRMS
              </button>
              <button type="button" id="btnQuickManager" style="padding: 8px 4px; background: var(--k-violet-soft); border: 1.5px solid var(--k-violet-border); color: var(--k-violet-text); border-radius: 10px; font-size: 0.72rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px; transition: 0.2s;" onmouseover="this.style.background='#fae8ff'" onmouseout="this.style.background='var(--k-violet-soft)'">
                <i data-lucide="briefcase" style="width:13px; height:13px;"></i> Manager
              </button>
              <button type="button" id="btnQuickEmployee" style="padding: 8px 4px; background: var(--k-warning-soft); border: 1.5px solid var(--k-warning-border); color: var(--k-warning-text); border-radius: 10px; font-size: 0.72rem; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 4px; transition: 0.2s;" onmouseover="this.style.background='var(--k-warning-soft)'" onmouseout="this.style.background='var(--k-warning-soft)'">
                <i data-lucide="user" style="width:13px; height:13px;"></i> Employee
              </button>
            </div>
          </div>
`;

export const DEMO_ROLES_BUTTON_HTML = `            <button type="button" id="credentialsBtn" class="btn-social" title="Quick Role Login">
              <i data-lucide="key" style="color: var(--k-accent-text);"></i>
              <span>Demo Roles</span>
            </button>`;

export const DEMO_MODAL_HTML = `  <!-- Demo Roles Selector Modal -->
  <div id="demoRolesModal" style="position:fixed; inset:0; background:rgba(15,23,42,0.5); backdrop-filter:blur(8px); display:none; align-items:center; justify-content:center; z-index:9999; padding:1.5rem;">
    <div style="background:var(--k-surface); padding:2rem; border-radius:24px; width:100%; max-width:440px; text-align:left; border:1px solid var(--k-accent-border); box-shadow:0 25px 50px -12px rgba(0,0,0,0.25); position:relative;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
        <div style="display:flex; align-items:center; gap:10px;">
          <div style="width:36px; height:36px; border-radius:10px; background:var(--k-accent-soft); color:var(--k-accent-text); display:flex; align-items:center; justify-content:center;">
            <i data-lucide="shield-check" style="width:20px; height:20px;"></i>
          </div>
          <h3 style="margin:0; font-size:1.25rem; font-weight:800; color:var(--k-text);">Quick Role Access</h3>
        </div>
        <button id="closeDemoRolesBtn" style="background:transparent; border:none; color:var(--k-muted); font-size:1.2rem; cursor:pointer; padding:4px;">✕</button>
      </div>
      <p style="color:var(--k-muted); font-size:0.85rem; margin-bottom:1.5rem; line-height:1.5;">Choose a verified role credential to test workspace permissions and dashboards instantly:</p>

      <div style="display:flex; flex-direction:column; gap:12px;">
        <!-- Super Admin Card -->
        <div id="selectSuperAdmin" style="border:1.5px solid var(--k-border); border-radius:14px; padding:14px; cursor:pointer; transition:0.2s; background:var(--k-subtle);" onmouseover="this.style.borderColor='#2563eb'; this.style.background='var(--k-info-soft)';" onmouseout="this.style.borderColor='#e2e8f0'; this.style.background='var(--k-subtle)';">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:700; font-size:0.95rem; color:var(--k-text);">Super Admin</span>
            <span style="font-size:0.7rem; font-weight:700; background:var(--k-accent-soft); color:var(--k-accent-text); padding:2px 8px; border-radius:20px;">Full Access</span>
          </div>
          <div style="font-size:0.8rem; color:var(--k-muted);">Signs in to the <strong style="color:var(--k-text);">demo organization</strong></div>
          <div style="font-size:0.75rem; color:var(--k-muted); margin-top:2px;">Routes to Admin Executive Dashboard</div>
        </div>

        <!-- HR Admin Card -->
        <div id="selectHrAdmin" style="border:1.5px solid var(--k-border); border-radius:14px; padding:14px; cursor:pointer; transition:0.2s; background:var(--k-subtle);" onmouseover="this.style.borderColor='#059669'; this.style.background='var(--k-success-soft)';" onmouseout="this.style.borderColor='#e2e8f0'; this.style.background='var(--k-subtle)';">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:700; font-size:0.95rem; color:var(--k-text);">HR Admin</span>
            <span style="font-size:0.7rem; font-weight:700; background:var(--k-success-soft); color:var(--k-success-text); padding:2px 8px; border-radius:20px;">HRMS Console</span>
          </div>
          <div style="font-size:0.8rem; color:var(--k-muted);">Signs in to the <strong style="color:var(--k-text);">demo organization</strong></div>
          <div style="font-size:0.75rem; color:var(--k-muted); margin-top:2px;">Routes to HRMS Management Dashboard</div>
        </div>

        <!-- Manager Card -->
        <div id="selectManager" style="border:1.5px solid var(--k-border); border-radius:14px; padding:14px; cursor:pointer; transition:0.2s; background:var(--k-subtle);" onmouseover="this.style.borderColor='#a855f7'; this.style.background='var(--k-violet-soft)';" onmouseout="this.style.borderColor='#e2e8f0'; this.style.background='var(--k-subtle)';">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:700; font-size:0.95rem; color:var(--k-text);">Manager (Cybersecurity)</span>
            <span style="font-size:0.7rem; font-weight:700; background:var(--k-violet-soft); color:var(--k-violet-text); padding:2px 8px; border-radius:20px;">Command Center</span>
          </div>
          <div style="font-size:0.8rem; color:var(--k-muted);">Signs in to the <strong style="color:var(--k-text);">demo organization</strong></div>
          <div style="font-size:0.75rem; color:var(--k-muted); margin-top:2px;">Routes to Manager Command Center</div>
        </div>

        <!-- Employee Card -->
        <div id="selectEmployee" style="border:1.5px solid var(--k-border); border-radius:14px; padding:14px; cursor:pointer; transition:0.2s; background:var(--k-subtle);" onmouseover="this.style.borderColor='#f97316'; this.style.background='var(--k-warning-soft)';" onmouseout="this.style.borderColor='#e2e8f0'; this.style.background='var(--k-subtle)';">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:700; font-size:0.95rem; color:var(--k-text);">Employee (Engineering)</span>
            <span style="font-size:0.7rem; font-weight:700; background:var(--k-warning-soft); color:var(--k-warning-text); padding:2px 8px; border-radius:20px;">Self-Service</span>
          </div>
          <div style="font-size:0.8rem; color:var(--k-muted);">Signs in to the <strong style="color:var(--k-text);">demo organization</strong></div>
          <div style="font-size:0.75rem; color:var(--k-muted); margin-top:2px;">Routes to Employee Self-Service Portal</div>
        </div>
      </div>

      <div style="margin-top:1.5rem; padding-top:1rem; border-top:1px solid var(--k-border); font-size:0.78rem; color:var(--k-muted); text-align:center;">
        Or register a new account on the <a href="signup.html" style="color:var(--k-accent-text); font-weight:600; text-decoration:none;">Sign Up Page</a>
      </div>
    </div>
  </div>`;
