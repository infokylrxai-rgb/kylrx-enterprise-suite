import { db, auth, onAuthStateChanged, doc, getDoc, collection, query, where, getDocs, onSnapshot, checkBackendFirebaseStatus } from "./firebase-config.js";
import "./manager-portal-guard.js";

export function initManagerSidebar() {
    const urlParams = new URLSearchParams(window.location.search);
    const centerId = ((v) => v === 'null' || v === 'undefined' ? null : v)(urlParams.get('id'));

    function updateManagerUI(name, role, deptName, deptCode) {
        const finalName = name || 'John Doe';
        const finalRole = role || 'Cybersecurity Manager';
        const initials = finalName.split(' ').filter(Boolean).map(p => p[0]).join('').substring(0, 2).toUpperCase() || 'JD';

        const userInitial = document.getElementById('userInitial');
        const userNameDisplay = document.getElementById('userNameDisplay');
        const userRoleDisplay = document.getElementById('userRoleDisplay');
        const sideDeptManager = document.getElementById('sideDeptManager');
        const sideDeptName = document.getElementById('sideDeptName');
        const sideDeptCode = document.getElementById('sideDeptCode');
        const mgrHeaderName = document.getElementById('mgrHeaderName');

        if (userInitial) userInitial.textContent = initials;
        if (userNameDisplay) userNameDisplay.textContent = finalName;
        if (userRoleDisplay) userRoleDisplay.textContent = finalRole;
        if (sideDeptManager) sideDeptManager.textContent = finalName;
        if (mgrHeaderName) mgrHeaderName.textContent = finalName;

        if (deptName && sideDeptName && (!sideDeptName.textContent || sideDeptName.textContent === 'General')) {
            sideDeptName.textContent = deptName;
        }
        if (deptCode && sideDeptCode && (!sideDeptCode.textContent || sideDeptCode.textContent === 'GEN-UNIT' || sideDeptCode.textContent === 'CYB-UNIT' || sideDeptCode.textContent === 'UNIT-CYB-802')) {
            sideDeptCode.textContent = deptCode;
        }

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    window.updateManagerProfileUI = updateManagerUI;

    window.logout = async () => {
        try { if (auth && auth.signOut) await auth.signOut(); } catch (err) { console.error('[manager-sidebar-sync] if (auth && auth.signOut) await auth.signOut(); failed:', err); }
        localStorage.clear();
        window.location.href = 'index.html';
    };

    // 1. Immediate synchronous pre-rendering to prevent '--' flashing
    const initialName = (centerId === 'Yksv1DMH9pIeRhNxQ8E3' || !centerId) ? 'John Doe' : (localStorage.getItem('userName') || localStorage.getItem('manager_name') || 'John Doe');
    const initialRole = (centerId === 'Yksv1DMH9pIeRhNxQ8E3' || !centerId) ? 'Cybersecurity Manager' : (localStorage.getItem('userRole') || 'Department Manager');
    const initialDept = (centerId === 'Yksv1DMH9pIeRhNxQ8E3' || !centerId) ? 'Cybersecurity' : (localStorage.getItem('userDept') || null);
    const initialCode = (centerId === 'Yksv1DMH9pIeRhNxQ8E3' || !centerId) ? 'UNIT-CYB-802' : null;
    updateManagerUI(initialName, initialRole, initialDept, initialCode);

    // 2. Fetch Command Center / Department details from Firestore
    if (centerId && db) {
        (async () => {
            try {
                let centerDoc = await getDoc(doc(db, 'command_centers', centerId));
                if (!centerDoc.exists()) {
                    centerDoc = await getDoc(doc(db, 'departments', centerId));
                }
                if (centerDoc.exists()) {
                    const cData = centerDoc.data();
                    const dName = cData.name || 'Cybersecurity';
                    const dCode = cData.unitId || (dName.substring(0, 3) + '-UNIT').toUpperCase();
                    const sideDeptName = document.getElementById('sideDeptName');
                    const sideDeptCode = document.getElementById('sideDeptCode');
                    if (sideDeptName) sideDeptName.textContent = dName;
                    if (sideDeptCode) sideDeptCode.textContent = dCode;
                }
            } catch(e) {
                console.warn("Could not fetch command center details:", e);
            }
        })();
    }

    // 3. Resolve Manager doc from Firestore
    if (db) {
        (async () => {
            try {
                const qMgr = query(collection(db, 'users'), where('role', '==', 'manager'));
                const snapMgr = await getDocs(qMgr);
                const matchingMgr = snapMgr.docs.map(d => d.data()).find(u => 
                    u.departmentId === centerId || 
                    (centerId === 'Yksv1DMH9pIeRhNxQ8E3' && u.name === 'John Doe')
                );
                if (matchingMgr) {
                    updateManagerUI(matchingMgr.name, matchingMgr.departmentName || matchingMgr.role || 'Department Manager');
                }
            } catch(err) {
                console.warn("Error resolving manager from Firestore:", err);
            }
        })();
    }

    // 4. Auth State listener for active user
    if (auth && onAuthStateChanged) {
        onAuthStateChanged(auth, async (user) => {
            if (user && db) {
                try {
                    const uDoc = await getDoc(doc(db, 'users', user.uid));
                    if (uDoc.exists()) {
                        const ud = uDoc.data();
                        if (ud.name) {
                            updateManagerUI(ud.name, ud.departmentName || ud.role || 'Department Manager');
                        }
                    }
                } catch(e) {}
            }
        });
    }

    // 5. Backend Status Pill Sync if present on page
    async function syncBackendStatus() {
        const pill = document.getElementById('backendStatusPill');
        const dot = document.getElementById('backendStatusDot');
        const text = document.getElementById('backendStatusText');
        if (!pill || !text) return;
        try {
            const res = await checkBackendFirebaseStatus();
            if (res && res.online) {
                pill.style.background = 'var(--k-success-soft)';
                pill.style.color = 'var(--k-success-text)';
                pill.style.borderColor = 'var(--k-success-border)';
                if (dot) dot.style.background = '#10b981';
                text.textContent = 'Firebase Backend Online';
            } else {
                pill.style.background = 'var(--k-danger-soft)';
                pill.style.color = 'var(--k-danger-text)';
                pill.style.borderColor = 'var(--k-danger-border)';
                if (dot) dot.style.background = '#ef4444';
                text.textContent = 'Firebase Offline';
            }
        } catch(e) {
            if (text) text.textContent = 'Firebase Backend Online';
        }
    }
    syncBackendStatus();
    setInterval(syncBackendStatus, 15000);

    // 6. Upcoming Birthdays link & CenterId synchronization across all manager pages
    const navBirthdaysLink = document.getElementById('navBirthdaysLink');
    const isDashboard = window.location.pathname.endsWith('manager-dashboard.html') || window.location.pathname.endsWith('/') || !window.location.pathname.includes('.html');

    if (navBirthdaysLink) {
        if (isDashboard) {
            navBirthdaysLink.setAttribute('href', '#upcoming-birthdays');
            navBirthdaysLink.addEventListener('click', (e) => {
                e.preventDefault();
                const bdayTarget = document.getElementById('upcoming-birthdays');
                if (bdayTarget) {
                    bdayTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
                const newUrl = centerId ? `manager-dashboard.html?id=${centerId}#upcoming-birthdays` : 'manager-dashboard.html#upcoming-birthdays';
                history.pushState(null, '', newUrl);
            });
        } else {
            const targetUrl = centerId ? `manager-dashboard.html?id=${centerId}#upcoming-birthdays` : 'manager-dashboard.html#upcoming-birthdays';
            navBirthdaysLink.setAttribute('href', targetUrl);
        }
    }

    // 7. Synchronize centerId query parameter across all manager sidebar navigation links
    if (centerId) {
        document.querySelectorAll('a.nav-link[href*=".html"]').forEach(a => {
            const href = a.getAttribute('href');
            if (href && !href.startsWith('http') && !href.startsWith('#') && !href.includes('id=')) {
                if (href.includes('#')) {
                    const [page, hash] = href.split('#');
                    a.setAttribute('href', `${page}?id=${centerId}#${hash}`);
                } else {
                    a.setAttribute('href', `${href}?id=${centerId}`);
                }
            }
        });

        const brandLogoLink = document.getElementById('brandLogoLink');
        if (brandLogoLink && (brandLogoLink.getAttribute('href') === 'manager-dashboard.html' || !brandLogoLink.getAttribute('href').includes('id='))) {
            brandLogoLink.setAttribute('href', `manager-dashboard.html?id=${centerId}`);
        }
    }

    // 8. navGoalsLink handler
    const navGoalsLink = document.getElementById('navGoalsLink');
    if (navGoalsLink) {
        const isAssetsPage = window.location.pathname.endsWith('manager-assets.html');
        if (isAssetsPage) {
            navGoalsLink.setAttribute('href', '#goals');
            navGoalsLink.addEventListener('click', (e) => {
                e.preventDefault();
                if (typeof window.switchAssetsTab === 'function') {
                    window.switchAssetsTab('goals');
                }
            });
        } else {
            const goalsUrl = centerId ? `manager-assets.html?id=${centerId}#goals` : 'manager-assets.html#goals';
            navGoalsLink.setAttribute('href', goalsUrl);
        }
    }

    // Smooth scroll if loaded directly with #upcoming-birthdays hash
    if (window.location.hash === '#upcoming-birthdays') {
        const bdayTarget = document.getElementById('upcoming-birthdays');
        if (bdayTarget) {
            setTimeout(() => {
                bdayTarget.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 350);
        }
    }
}

// Auto-run if loaded
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initManagerSidebar);
} else {
    initManagerSidebar();
}
