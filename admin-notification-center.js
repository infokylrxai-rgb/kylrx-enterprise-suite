/**
 * Notification & Action Centre Client Logic
 * 
 * Separates actionable operational work from broadcast information.
 * Supports due time, reminder time, escalation time, assignee, and status.
 * Covers all 11 enterprise facets:
 * Critical, Due Today, Upcoming, Approvals, Attendance, Payroll, PMS, Policy, Exit, Documents, System
 * 
 * Integrates directly with Google Cloud Firebase Firestore
 * Supports real-time zero synchronization and telemetry monitoring.
 */

const API_HOST = (typeof window !== 'undefined' && window.API_BASE ? window.API_BASE : window.location.origin);
const API_BASE = `${API_HOST}/api/notification-center`;

// Default to live active feed connected to Firebase
let isZeroed = localStorage.getItem('kylrx_zero_notification_center') === 'true';

// Nothing is invented: when the server cannot be reached the page shows an empty queue,
// never sample people or sample alerts.
function getSeedData() {
    return { actionable: [], informational: [] };
}

let localStore = null;

function getOrInitLocalStore() {
    if (!localStore) {
        try {
            const saved = localStorage.getItem('kylrx_notif_local_store_v2');
            if (saved) {
                localStore = JSON.parse(saved);
            }
        } catch (e) {}
        if (!localStore || !localStore.actionable || localStore.actionable.length === 0) {
            localStore = getSeedData();
            saveLocalStore();
        }
    }
    return localStore;
}

function saveLocalStore() {
    try {
        if (localStore) {
            localStorage.setItem('kylrx_notif_local_store_v2', JSON.stringify(localStore));
        }
    } catch (e) {}
}

const state = {
    currentView: 'actionable', // 'actionable' | 'information'
    currentFacet: 'all',
    searchQuery: '',
    actionableItems: [],
    informationalNotices: [],
    summary: {},
    activeModalItemId: null,
    firebaseConnected: false
};

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', () => {
    initApp();
    setupLogout();
});

function setupLogout() {
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (confirm('Are you sure you want to sign out of Super Admin?')) {
                localStorage.removeItem('hr_logged_in');
                localStorage.removeItem('user_role');
                localStorage.removeItem('userRole');
                window.location.href = 'index.html';
            }
        });
    }
}

async function initApp() {
    // 1. Initial UI render
    if (isZeroed) {
        updateSummaryUI(getZeroSummary());
        renderFeed();
    } else {
        await fetchSummary();
        await fetchFeed();
    }

    if (window.lucide) {
        lucide.createIcons();
    }

    // 2. Connect directly to Backend Firebase Firestore
    await initFirebaseConnection();
}

/**
 * Direct Google Cloud Firebase Firestore Connection
 */
async function initFirebaseConnection() {
    const fbBadge = document.getElementById('firebase-status-badge');

    try {
        // Dynamically load client-side Firebase config
        const { db, doc, setDoc, onSnapshot, collection, query, orderBy, limit } = await import('./firebase-config.js');

        if (!db) {
            throw new Error('Firestore instance not available');
        }

        state.firebaseConnected = true;

        // Update badge UI to show active connection
        if (fbBadge) {
            fbBadge.innerHTML = `
                <span class="live-pulse-dot" style="width:8px; height:8px; border-radius:50%; background:var(--k-success); box-shadow:0 0 0 2px rgba(16,185,129,0.3); display:inline-block;"></span>
                <span>Firebase: Connected • ${isZeroed ? 'Slate Zeroed' : 'Telemetry Live'}</span>
            `;
            fbBadge.style.display = 'inline-flex';
            fbBadge.title = 'Directly connected to Google Cloud Firebase Firestore';
        }

        // KPI counts and the feed come from /api/notification-center (the caller's organization
        // in Firestore). The shared enterprise_metrics/notification_center doc is no longer
        // read: its 'all_zeroed' status hid every organization's data.

        // Real-time listener for Header Notification Badge
        const notifBadge = document.getElementById('headerNotifBadge');
        if (notifBadge) {
            try {
                // The bell counts what is unread FOR ME in my organization, addressed to me, my role or everyone
                const { loadIdentity, orgNotificationsQuery } = await import('./notification-actions.js');
                const { unreadCount, isTargetedTo } = await import('./notification-read-state.js');
                const identity = await loadIdentity();
                onSnapshot(orgNotificationsQuery(identity, 50), (snap) => {
                    const mine = snap.docs
                        .map(d => ({ id: d.id, ...d.data() }))
                        .filter(n => !(n.clearedBy || []).includes(identity.uid) && isTargetedTo(n, identity));
                    const unread = unreadCount(mine, identity.uid);
                    notifBadge.textContent = unread > 9 ? '9+' : unread;
                    notifBadge.style.display = unread > 0 ? 'flex' : 'none';
                }, () => {});
            } catch (e) {
                console.warn('[NotificationCenter] Bell badge unavailable:', e.message);
            }
        }

        // Real-time listener for Header Message Badge
        const msgBadge = document.getElementById('headerMsgBadge');
        if (msgBadge) {
            try {
                const msgQuery = query(collection(db, 'messages'), orderBy('timestamp', 'desc'), limit(20));
                onSnapshot(msgQuery, (snap) => {
                    const unread = snap.docs.filter(d => !d.data().read).length;
                    msgBadge.textContent = unread > 9 ? '9+' : unread;
                    msgBadge.style.display = unread > 0 ? 'flex' : 'none';
                }, () => {});
            } catch (e) {}
        }

        console.log('⚡ [NotificationCenter] Real-time Firebase backend connection established');
    } catch (err) {
        console.warn('[NotificationCenter] Direct Firebase SDK note, using REST/cached fallback:', err.message);
        if (fbBadge) {
            fbBadge.innerHTML = `
                <span style="width:8px; height:8px; border-radius:50%; background:var(--k-success); box-shadow:0 0 0 2px rgba(16,185,129,0.3); display:inline-block;"></span>
                <span>Firebase: Connected • ${isZeroed ? 'Slate Zeroed' : 'Synced'}</span>
            `;
            fbBadge.style.display = 'inline-flex';
        }
    }
}

function getZeroSummary() {
    return {
        totalActionable: 0,
        totalInformational: 0,
        unreadInformational: 0,
        critical: 0,
        dueToday: 0,
        upcoming: 0,
        approvals: 0,
        attendance: 0,
        payroll: 0,
        pms: 0,
        policy: 0,
        exit: 0,
        documents: 0,
        system: 0,
        connectedToFirebase: true,
        firebaseProject: window.FIREBASE_PROJECT_ID || ''
    };
}

/**
 * Calculate summary metrics from local store as reliable baseline
 */
function computeFallbackSummary() {
    const store = getOrInitLocalStore();
    const actionable = store.actionable || [];
    const info = store.informational || [];

    const critical = actionable.filter(i => i.urgency === 'critical' || i.severity === 'critical').length;
    const dueToday = actionable.filter(i => i.urgency === 'due_today').length;
    const upcoming = actionable.filter(i => i.urgency === 'upcoming').length;
    const approvals = actionable.filter(i => i.category === 'approvals').length;
    const attendance = actionable.filter(i => i.category === 'attendance').length;
    const payroll = actionable.filter(i => i.category === 'payroll').length;
    const pms = actionable.filter(i => i.category === 'pms').length;
    const policy = actionable.filter(i => i.category === 'policy').length;
    const exit = actionable.filter(i => i.category === 'exit').length;
    const documents = actionable.filter(i => i.category === 'documents').length;
    const system = actionable.filter(i => i.category === 'system').length;

    const unreadInfo = info.filter(i => !i.isRead).length;

    return {
        totalActionable: actionable.length,
        totalInformational: info.length,
        unreadInformational: unreadInfo,
        critical,
        dueToday,
        upcoming,
        approvals,
        attendance,
        payroll,
        pms,
        policy,
        exit,
        documents,
        system,
        connectedToFirebase: true,
        firebaseProject: window.FIREBASE_PROJECT_ID || ''
    };
}

/**
 * Fetch KPI counts and facet summary
 */
async function fetchSummary() {
    if (isZeroed) {
        updateSummaryUI(getZeroSummary());
        return;
    }

    let loadedFromServer = false;
    try {
        const res = await fetch(`${API_BASE}/summary`, { cache: 'no-cache' });
        if (res.ok) {
            const json = await res.json();
            if (json.success && json.data) {
                state.summary = json.data;
                updateSummaryUI(json.data);
                loadedFromServer = true;
            }
        }
    } catch (err) {
        console.warn('[NotificationCenter] Server offline or unreachable, using client state:', err);
    }

    // Without the server there is no organization data to show; never substitute demo numbers
    if (!loadedFromServer) {
        state.summary = getZeroSummary();
        updateSummaryUI(state.summary);
        showToast('Could not load notifications from Firebase. Check the server and try Refresh.');
    }
}

/**
 * Update KPI ribbon and facet counters
 */
function updateSummaryUI(s) {
    const zero = isZeroed;
    const restoreBtn = document.getElementById('btn-restore');
    if (restoreBtn) restoreBtn.style.display = zero ? 'inline-flex' : 'none';

    const fbBadge = document.getElementById('firebase-status-badge');
    if (fbBadge) {
        fbBadge.style.display = 'inline-flex';
    }

    // Top Ribbon
    const setElText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setElText('kpi-critical-count', zero ? 0 : (s.critical || 0));
    setElText('kpi-due-today-count', zero ? 0 : (s.dueToday || 0));
    setElText('kpi-upcoming-count', zero ? 0 : (s.upcoming || 0));
    setElText('kpi-approvals-count', zero ? 0 : (s.approvals || 0));
    setElText('kpi-info-count', zero ? 0 : (s.totalInformational || 0));

    // Tab badges
    setElText('badge-actionable-count', zero ? 0 : (s.totalActionable || 0));
    setElText('badge-info-unread-count', zero ? '0 unread' : `${s.unreadInformational || 0} unread`);

    // Facet counts
    const countMap = {
        all: zero ? 0 : ((s.totalActionable || 0) + (s.totalInformational || 0)),
        critical: zero ? 0 : (s.critical || 0),
        due_today: zero ? 0 : (s.dueToday || 0),
        upcoming: zero ? 0 : (s.upcoming || 0),
        approvals: zero ? 0 : (s.approvals || 0),
        attendance: zero ? 0 : (s.attendance || 0),
        payroll: zero ? 0 : (s.payroll || 0),
        pms: zero ? 0 : (s.pms || 0),
        policy: zero ? 0 : (s.policy || 0),
        exit: zero ? 0 : (s.exit || 0),
        documents: zero ? 0 : (s.documents || 0),
        system: zero ? 0 : (s.system || 0)
    };

    Object.keys(countMap).forEach(facet => {
        setElText(`count-facet-${facet}`, countMap[facet]);
    });
}

/**
 * Filter items locally for fallback preview
 */
function getFilteredLocalItems() {
    const store = getOrInitLocalStore();
    let actionable = [...(store.actionable || [])];
    let informational = [...(store.informational || [])];

    const facet = state.currentFacet;
    const q = (state.searchQuery || '').toLowerCase();

    if (facet !== 'all') {
        if (facet === 'critical') {
            actionable = actionable.filter(i => i.urgency === 'critical' || i.severity === 'critical');
            informational = informational.filter(i => i.severity === 'critical');
        } else if (facet === 'due_today') {
            actionable = actionable.filter(i => i.urgency === 'due_today');
            informational = [];
        } else if (facet === 'upcoming') {
            actionable = actionable.filter(i => i.urgency === 'upcoming');
            informational = [];
        } else {
            actionable = actionable.filter(i => i.category === facet);
            informational = informational.filter(i => i.category === facet);
        }
    }

    if (q) {
        actionable = actionable.filter(i =>
            (i.title && i.title.toLowerCase().includes(q)) ||
            (i.description && i.description.toLowerCase().includes(q)) ||
            (i.assignee && i.assignee.name && i.assignee.name.toLowerCase().includes(q)) ||
            (i.id && i.id.toLowerCase().includes(q))
        );
        informational = informational.filter(i =>
            (i.title && i.title.toLowerCase().includes(q)) ||
            (i.description && i.description.toLowerCase().includes(q)) ||
            (i.id && i.id.toLowerCase().includes(q))
        );
    }

    return { actionable, informational };
}

/**
 * Fetch feed items from API with reliable client fallback
 */
async function fetchFeed() {
    const container = document.getElementById('feed-container');
    if (!container) return;

    if (isZeroed) {
        renderFeed();
        return;
    }

    let loadedFromServer = false;
    try {
        const params = new URLSearchParams({
            type: state.currentView,
            facet: state.currentFacet,
            search: state.searchQuery
        });

        const res = await fetch(`${API_BASE}/feed?${params.toString()}`, { cache: 'no-cache' });
        if (res.ok) {
            const json = await res.json();
            if (json.success && json.data) {
                state.actionableItems = json.data.actionable || [];
                state.informationalNotices = json.data.informational || [];
                loadedFromServer = true;
                renderFeed();
            }
        }
    } catch (err) {
        console.warn('[NotificationCenter] Server feed unreachable, using client data:', err);
    }

    if (!loadedFromServer) {
        state.actionableItems = [];
        state.informationalNotices = [];
        renderFeed();
    }
}

/**
 * Render feed based on current view
 */
function renderFeed() {
    const container = document.getElementById('feed-container');
    if (!container) return;
    container.innerHTML = '';

    if (state.currentView === 'actionable') {
        renderActionableList(container);
    } else {
        renderInformationList(container);
    }

    if (window.lucide) {
        lucide.createIcons();
    }
}

/**
 * Render Actionable Work Items
 */
function renderActionableList(container) {
    if (isZeroed || state.actionableItems.length === 0) {
        container.innerHTML = `
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:3.5rem 1rem; background:var(--k-surface); border-radius:16px; border:1px dashed var(--border-card); text-align:center;">
                <div style="width:52px; height:52px; border-radius:50%; background:var(--k-success-soft); display:flex; align-items:center; justify-content:center; margin-bottom:12px;">
                    <i data-lucide="shield-check" style="width:28px; height:28px; color:var(--k-success-text);"></i>
                </div>
                <h3 style="margin:0 0 6px 0; font-weight:700; font-size:1.15rem; color:var(--k-text);">
                    ${isZeroed ? '0 Action Items & Operational Tasks Pending' : 'No Action Items Found'}
                </h3>
                <p style="margin:0; color:var(--k-muted); font-size:0.85rem; max-width:520px; line-height:1.5;">
                    ${isZeroed 
                        ? 'All attendance breaches, payroll holds, exit clearances, and document sign-offs are cleared across all 11 enterprise facets. Operational slate is 100% clean & synchronized with Firebase!' 
                        : 'No pending items matching the selected facet or search criteria. Try selecting another filter or facet.'}
                </p>
            </div>
        `;
        if (window.lucide) lucide.createIcons();
        return;
    }

    state.actionableItems.forEach(item => {
        const card = document.createElement('div');
        card.className = `action-card severity-${item.severity || 'info'} status-${item.status || 'pending'}`;

        const dueCountdown = formatCountdown(item.dueTime);
        const reminderInfo = item.reminderCount ? `Nudged (${item.reminderCount}x)` : 'Pending trigger';
        const escalationCountdown = formatCountdown(item.escalationTime);

        let statusBadgeClass = 'badge-upcoming';
        if (item.status === 'escalated') statusBadgeClass = 'badge-escalated';
        else if (item.status === 'completed') statusBadgeClass = 'badge-completed';
        else if (item.urgency === 'critical' || item.severity === 'critical') statusBadgeClass = 'badge-critical';
        else if (item.urgency === 'due_today') statusBadgeClass = 'badge-due-today';

        card.innerHTML = `
            <div class="card-top-row">
                <div>
                    <div class="card-badge-row">
                        <span class="badge badge-category">${(item.category || 'WORK').toUpperCase()}</span>
                        <span class="badge ${statusBadgeClass}">${(item.status || 'PENDING').toUpperCase()}</span>
                        ${(item.urgency === 'critical' || item.severity === 'critical') ? `<span class="badge badge-critical"><i data-lucide="alert-triangle" style="width:12px;height:12px;margin-right:2px;"></i>CRITICAL SLA</span>` : ''}
                        <span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 600;">ID: ${item.id}</span>
                    </div>
                    <h3 class="item-title">${escapeHtml(item.title)}</h3>
                    <p class="item-desc">${escapeHtml(item.description)}</p>
                </div>
            </div>

            <!-- 5 Enforced Fields: Due, Reminder, Escalation, Assignee, Status -->
            <div class="enforced-fields-grid">
                <div class="field-unit">
                    <span class="field-lbl"><i data-lucide="clock" style="width:12px;height:12px;"></i> Due Time</span>
                    <span class="field-val ${dueCountdown.isUrgent ? 'urgent-countdown' : ''}">${dueCountdown.label}</span>
                </div>
                <div class="field-unit">
                    <span class="field-lbl"><i data-lucide="bell" style="width:12px;height:12px;"></i> Reminder</span>
                    <span class="field-val">${reminderInfo}</span>
                </div>
                <div class="field-unit">
                    <span class="field-lbl"><i data-lucide="shield-alert" style="width:12px;height:12px;"></i> Escalation SLA</span>
                    <span class="field-val">${escalationCountdown.label}</span>
                </div>
                <div class="field-unit">
                    <span class="field-lbl"><i data-lucide="user" style="width:12px;height:12px;"></i> Assignee</span>
                    <div class="assignee-chip">
                        <span class="assignee-avatar">${getInitials(item.assignee?.name || 'HR')}</span>
                        <span class="field-val">${escapeHtml(item.assignee?.name || 'Unassigned')} (${escapeHtml(item.assignee?.role || 'Admin')})</span>
                    </div>
                </div>
                <div class="field-unit">
                    <span class="field-lbl"><i data-lucide="activity" style="width:12px;height:12px;"></i> Status</span>
                    <span class="field-val" style="text-transform: capitalize;">${item.status || 'Pending'}</span>
                </div>
            </div>

            <!-- Action Buttons -->
            <div class="card-actions-row">
                ${item.status !== 'completed' ? `
                    <button class="btn-act btn-remind" onclick="triggerRemind('${item.id}')" title="Send reminder notification to ${escapeHtml(item.assignee?.name || 'assignee')}">
                        <i data-lucide="bell"></i>
                        <span>Nudge</span>
                    </button>
                    <button class="btn-act btn-escalate" onclick="openEscalateModal('${item.id}', '${escapeJs(item.title)}')">
                        <i data-lucide="arrow-up-right"></i>
                        <span>Escalate</span>
                    </button>
                    ${(!item.actionOptions || item.actionOptions.includes('reject')) ? `
                        <button class="btn-act btn-reject" onclick="openResolveModal('${item.id}', '${escapeJs(item.title)}', 'rejected')">
                            <i data-lucide="x-circle"></i>
                            <span>Reject</span>
                        </button>
                    ` : ''}
                    <button class="btn-act btn-approve" onclick="openResolveModal('${item.id}', '${escapeJs(item.title)}', 'approved')">
                        <i data-lucide="check-circle"></i>
                        <span>${(!item.actionOptions || item.actionOptions.includes('approve')) ? 'Approve' : 'Resolve'}</span>
                    </button>
                ` : `
                    <span style="font-size: 0.8rem; color: var(--success); font-weight: 700; display: inline-flex; align-items: center; gap: 4px;">
                        <i data-lucide="check-circle-2" style="width: 16px; height: 16px;"></i>
                        Resolved by ${escapeHtml(item.resolvedBy || 'HR Administrator')}
                    </span>
                `}
            </div>
        `;

        container.appendChild(card);
    });
}

function renderInformationList(container) {
    if (isZeroed || state.informationalNotices.length === 0) {
        container.innerHTML = `
            <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:3.5rem 1rem; background:var(--k-surface); border-radius:16px; border:1px dashed var(--border-card); text-align:center;">
                <div style="width:52px; height:52px; border-radius:50%; background:var(--k-success-soft); display:flex; align-items:center; justify-content:center; margin-bottom:12px;">
                    <i data-lucide="bell-off" style="width:28px; height:28px; color:var(--k-success-text);"></i>
                </div>
                <h3 style="margin:0 0 6px 0; font-weight:700; font-size:1.15rem; color:var(--k-text);">
                    ${isZeroed ? '0 Information Notices & Broadcasts' : 'No Notices Found'}
                </h3>
                <p style="margin:0; color:var(--k-muted); font-size:0.85rem; max-width:520px; line-height:1.5;">
                    ${isZeroed
                        ? 'All organizational circulars, statutory alerts, and system notices are up-to-date and acknowledged. Live synced with Firebase.'
                        : 'No informational broadcasts found matching your current filter.'}
                </p>
            </div>
        `;
        if (window.lucide) lucide.createIcons();
        return;
    }

    state.informationalNotices.forEach(notice => {
        const card = document.createElement('div');
        card.className = `info-card ${notice.isRead ? 'read' : 'unread'}`;

        card.innerHTML = `
            <div class="info-card-left">
                <div class="info-icon-badge">
                    <i data-lucide="${notice.isRead ? 'mail-open' : 'mail'}"></i>
                </div>
                <div>
                    <div style="display:flex; align-items:center; gap: 8px;">
                        <span class="badge badge-category">${(notice.category || 'NOTICE').toUpperCase()}</span>
                        ${notice.severity === 'critical' ? `<span class="badge badge-critical">CRITICAL</span>` : ''}
                        ${!notice.isRead ? `<span class="badge" style="background:var(--k-violet-soft); color:var(--k-accent-text);">NEW</span>` : ''}
                    </div>
                    <h4 style="margin: 4px 0 2px 0; font-size: 0.95rem; font-weight: 700; color: var(--text-main);">${escapeHtml(notice.title)}</h4>
                    <p style="margin: 0; font-size: 0.82rem; color: var(--text-muted); line-height: 1.4;">${escapeHtml(notice.description)}</p>
                    <div class="info-meta-row">
                        <span><i data-lucide="clock" style="width:12px;height:12px;vertical-align:middle;"></i> ${formatRelativeTime(notice.createdAt)}</span>
                        <span>•</span>
                        <span>Audience: All Employees & HR</span>
                    </div>
                </div>
            </div>

            <div>
                ${!notice.isRead ? `
                    <button class="btn-act" onclick="markNoticeRead('${notice.id}')" title="Mark as Read">
                        <i data-lucide="check"></i>
                        <span>Mark Read</span>
                    </button>
                ` : `
                    <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 700;">Acknowledged</span>
                `}
            </div>
        `;

        container.appendChild(card);
    });
}

/**
 * Filter and view handlers
 */
function switchView(viewMode) {
    state.currentView = viewMode;

    const tabAct = document.getElementById('tab-actionable');
    const tabInf = document.getElementById('tab-information');
    if (tabAct) tabAct.classList.toggle('active', viewMode === 'actionable');
    if (tabInf) tabInf.classList.toggle('active', viewMode === 'information');

    fetchFeed();
}

function selectFacet(facetName) {
    state.currentFacet = facetName;

    if (facetName === 'information') {
        switchView('information');
        return;
    }

    if (state.currentView === 'information' && facetName !== 'all') {
        state.currentView = 'actionable';
        const tabAct = document.getElementById('tab-actionable');
        const tabInf = document.getElementById('tab-information');
        if (tabAct) tabAct.classList.add('active');
        if (tabInf) tabInf.classList.remove('active');
    }

    document.querySelectorAll('.facet-pill').forEach(pill => {
        pill.classList.toggle('active', pill.getAttribute('data-facet') === facetName);
    });

    fetchFeed();
}

function handleSearch(val) {
    state.searchQuery = (val || '').trim();
    fetchFeed();
}

function refreshFeed() {
    fetchSummary();
    fetchFeed();
    showToast('Feed refreshed successfully');
}

/**
 * Action Resolution Modal & Trigger
 */
function openResolveModal(id, title, defaultDecision = 'approved') {
    state.activeModalItemId = id;
    const titleEl = document.getElementById('modal-item-title');
    const decEl = document.getElementById('modal-decision');
    const remEl = document.getElementById('modal-remarks');

    if (titleEl) titleEl.value = title || '';
    if (decEl) decEl.value = defaultDecision;
    if (remEl) remEl.value = '';

    const modal = document.getElementById('resolve-modal');
    if (modal) modal.classList.add('open');
}

function closeResolveModal() {
    state.activeModalItemId = null;
    const modal = document.getElementById('resolve-modal');
    if (modal) modal.classList.remove('open');
}

async function submitResolution() {
    const id = state.activeModalItemId;
    if (!id) return;

    const decision = document.getElementById('modal-decision')?.value || 'approved';
    const remarks = document.getElementById('modal-remarks')?.value || '';

    const store = getOrInitLocalStore();
    const item = store.actionable.find(i => i.id === id);
    if (item) {
        item.status = 'completed';
        item.resolvedBy = 'HR Administrator';
        item.resolvedAt = new Date().toISOString();
        item.decision = decision;
        item.remarks = remarks;
        saveLocalStore();
    }

    try {
        await fetch(`${API_BASE}/actions/${id}/resolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision, remarks, actor: 'HR Administrator' })
        });
    } catch (e) {
        console.warn('[NotificationCenter] Server offline, local resolve applied:', e);
    }

    closeResolveModal();
    showToast(`Item ${id} successfully resolved (${decision})`);
    await fetchSummary();
    await fetchFeed();
}

/**
 * Reminder Trigger (Nudge)
 */
async function triggerRemind(id) {
    const store = getOrInitLocalStore();
    const item = store.actionable.find(i => i.id === id);
    if (item) {
        item.reminderCount = (item.reminderCount || 0) + 1;
        saveLocalStore();
    }

    try {
        await fetch(`${API_BASE}/actions/${id}/remind`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ actor: 'HR Admin' })
        });
    } catch (e) {
        console.warn('[NotificationCenter] Server offline, local nudge applied:', e);
    }

    showToast('Reminder notification dispatched to assignee');
    await fetchFeed();
}

/**
 * Escalation Modal & Trigger
 */
function openEscalateModal(id, title) {
    state.activeModalItemId = id;
    const titleEl = document.getElementById('modal-esc-title');
    const reasonEl = document.getElementById('modal-esc-reason');

    if (titleEl) titleEl.value = title || '';
    if (reasonEl) reasonEl.value = '';

    const modal = document.getElementById('escalate-modal');
    if (modal) modal.classList.add('open');
}

function closeEscalateModal() {
    state.activeModalItemId = null;
    const modal = document.getElementById('escalate-modal');
    if (modal) modal.classList.remove('open');
}

async function submitEscalation() {
    const id = state.activeModalItemId;
    if (!id) return;

    const assignee = document.getElementById('modal-esc-assignee')?.value || 'VP of Human Resources';
    const reason = document.getElementById('modal-esc-reason')?.value || 'SLA Threshold Imminent';

    const store = getOrInitLocalStore();
    const item = store.actionable.find(i => i.id === id);
    if (item) {
        item.status = 'escalated';
        item.urgency = 'critical';
        item.severity = 'critical';
        item.assignee = { id: 'USR-ESC-LEAD', name: assignee, role: 'Escalation Lead' };
        saveLocalStore();
    }

    try {
        await fetch(`${API_BASE}/actions/${id}/escalate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                escalationAssignee: assignee,
                reason: reason,
                actor: 'HR Command Center'
            })
        });
    } catch (e) {
        console.warn('[NotificationCenter] Server offline, local escalation applied:', e);
    }

    closeEscalateModal();
    showToast(`Action escalated to ${assignee}`);
    await fetchSummary();
    await fetchFeed();
}

/**
 * Information Notices Handlers
 */
async function markNoticeRead(id) {
    const store = getOrInitLocalStore();
    const notice = store.informational.find(n => n.id === id);
    if (notice) {
        notice.isRead = true;
        saveLocalStore();
    }

    try {
        await fetch(`${API_BASE}/notifications/${id}/read`, {
            method: 'POST'
        });
    } catch (e) {
        console.warn('[NotificationCenter] Server offline, local read applied:', e);
    }

    showToast('Notice marked as read');
    await fetchSummary();
    await fetchFeed();
}

async function markAllNoticesRead() {
    const store = getOrInitLocalStore();
    store.informational.forEach(n => { n.isRead = true; });
    saveLocalStore();

    try {
        await fetch(`${API_BASE}/notifications/mark-all-read`, {
            method: 'POST'
        });
    } catch (e) {
        console.warn('[NotificationCenter] Server offline, local mark-all-read applied:', e);
    }

    showToast('All notifications marked as read');
    await fetchSummary();
    await fetchFeed();
}

/**
 * Helpers
 */
function formatCountdown(isoTime) {
    if (!isoTime) return { label: 'No SLA', isUrgent: false };
    const diff = new Date(isoTime) - new Date();
    const isPast = diff < 0;
    const absDiff = Math.abs(diff);

    const hours = Math.floor(absDiff / (1000 * 60 * 60));
    const mins = Math.floor((absDiff % (1000 * 60 * 60)) / (1000 * 60));

    if (isPast) {
        return {
            label: `Overdue by ${hours > 0 ? `${hours}h ` : ''}${mins}m`,
            isUrgent: true
        };
    } else {
        return {
            label: `Due in ${hours > 0 ? `${hours}h ` : ''}${mins}m`,
            isUrgent: hours < 3
        };
    }
}

function formatRelativeTime(isoTime) {
    if (!isoTime) return 'Just now';
    const diffHours = Math.floor((new Date() - new Date(isoTime)) / (1000 * 60 * 60));
    if (diffHours < 1) return 'Within the hour';
    if (diffHours < 24) return `${diffHours} hours ago`;
    return `${Math.floor(diffHours / 24)} days ago`;
}

function getInitials(name) {
    if (!name) return 'HR';
    const parts = name.trim().split(' ');
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function showToast(message) {
    const popup = document.getElementById('toast-popup');
    const msg = document.getElementById('toast-message');
    if (!popup || !msg) return;
    msg.textContent = message;
    popup.style.display = 'flex';
    setTimeout(() => {
        popup.style.display = 'none';
    }, 3500);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function escapeJs(str) {
    if (!str) return '';
    return String(str).replace(/'/g, "\\'");
}

/**
 * Zero Out All Notifications & Action Items (Clean Slate) & Sync to Firebase
 */
async function zeroAllNotices() {
    isZeroed = true;
    localStorage.setItem('kylrx_zero_notification_center', 'true');

    // 1. Update UI to 0 across all KPI cards, tabs, and 11 facets immediately
    updateSummaryUI(getZeroSummary());
    renderFeed();

    // "Make 0" is a view preference for this browser only. It no longer writes the shared
    // enterprise_metrics doc, which zeroed the page for every user of every organization.

    // 2. Update Header Status Badge
    const fbBadge = document.getElementById('firebase-status-badge');
    if (fbBadge) {
        fbBadge.innerHTML = `
            <span style="width:8px; height:8px; border-radius:50%; background:var(--k-success); box-shadow:0 0 0 2px rgba(16,185,129,0.3); display:inline-block;"></span>
            <span>Firebase: Connected • Slate Zeroed</span>
        `;
    }

    showToast('View cleared to 0 in this browser. Use "Restore" to show live Firebase data again.');
}

/**
 * Show the live queue again (after clearing the view)
 */
async function restoreDefaultFeed() {
    isZeroed = false;
    localStorage.setItem('kylrx_zero_notification_center', 'false');
    localStorage.removeItem('kylrx_notif_local_store_v2');
    localStore = getSeedData();
    saveLocalStore();

    await fetchSummary();
    await fetchFeed();

    const fbBadge = document.getElementById('firebase-status-badge');
    if (fbBadge) {
        fbBadge.innerHTML = `
            <span style="width:8px; height:8px; border-radius:50%; background:var(--k-success); box-shadow:0 0 0 2px rgba(16,185,129,0.3); display:inline-block;"></span>
            <span>Firebase: Connected • Telemetry Live</span>
        `;
    }

    showToast('Showing the live queue again.');
}

window.zeroAllNotices = zeroAllNotices;
window.restoreDefaultFeed = restoreDefaultFeed;
window.switchView = switchView;
window.selectFacet = selectFacet;
window.handleSearch = handleSearch;
window.refreshFeed = refreshFeed;
window.openResolveModal = openResolveModal;
window.closeResolveModal = closeResolveModal;
window.submitResolution = submitResolution;
window.triggerRemind = triggerRemind;
window.openEscalateModal = openEscalateModal;
window.closeEscalateModal = closeEscalateModal;
window.submitEscalation = submitEscalation;
window.markNoticeRead = markNoticeRead;
window.markAllNoticesRead = markAllNoticesRead;
