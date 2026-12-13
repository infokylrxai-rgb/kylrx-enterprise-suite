/*
 * Puts a "Change password" link next to the logout button on every signed-in page, so every
 * user (employee, manager, HR, admin) can change their own password at account-password.html.
 *
 * The portals draw their logout control differently - a sidebar row (a.nav-link#logoutBtn),
 * an icon button (#logoutBtn, .btn-logout-mini) - so the link copies whichever it finds.
 * Some sidebars are drawn by script after load, hence the retries.
 */
(function () {
  'use strict';
  if (/account-password\.html$/.test(location.pathname)) return;

  function findLogout() {
    return document.getElementById('logoutBtn') ||
      document.querySelector('.btn-logout-mini') ||
      document.querySelector('[onclick^="logout("],[onclick^="handleLogout("]');
  }

  function add() {
    if (document.querySelector('[data-kylrx-change-password]')) return true;
    const logout = findLogout();
    if (!logout) return false;

    const link = document.createElement('a');
    link.href = 'account-password.html';
    link.dataset.kylrxChangePassword = '1';
    const icon = document.createElement('i');
    icon.setAttribute('data-lucide', 'key-round');

    if (logout.classList.contains('nav-link')) {
      // A sidebar row: same look as the other rows, in its own row above Logout
      link.className = 'nav-link';
      const text = document.createElement('span');
      text.textContent = 'Change password';
      link.append(icon, text);
      const row = logout.parentElement;
      if (row && row.classList.contains('nav-item')) {
        const item = document.createElement('div');
        item.className = row.className;
        item.appendChild(link);
        row.before(item);
      } else {
        logout.before(link);
      }
    } else {
      // An icon button: a matching icon beside it
      link.className = logout.className;
      link.title = 'Change password';
      link.setAttribute('aria-label', 'Change password');
      link.style.cssText = (logout.getAttribute('style') || '') + ';display:inline-flex;align-items:center;justify-content:center;text-decoration:none;';
      link.appendChild(icon);
      logout.before(link);
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
    return true;
  }

  function start() {
    if (add()) return;
    let tries = 0;
    const timer = setInterval(() => { if (add() || ++tries > 20) clearInterval(timer); }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

/*
 * The platform owner (info.kylrxai@gmail.com) also gets a "Companies" link, to platform-companies.html.
 *
 * Nobody else sees it: the link is added only after the server says this sign-in is the owner
 * (GET /api/platform/me, which checks the login itself, not an email typed anywhere). The answer is
 * kept for this tab while the sign-in token stays the same, so pages do not ask on every click.
 * Hiding the link is only tidiness; the Companies page and its API check the owner again.
 */
(function () {
  'use strict';
  const CACHE = 'kylrxPlatformOwner';

  function token() {
    try { return localStorage.getItem('hr_access_token') || ''; } catch (_) { return ''; }
  }
  async function isOwner() {
    const t = token();
    if (!t) return false;
    const tag = t.slice(-24);
    try {
      const hit = JSON.parse(sessionStorage.getItem(CACHE) || 'null');
      if (hit && hit.tag === tag) return hit.owner === true;
    } catch (_) {}
    try {
      const res = await fetch('/api/platform/me', { headers: { Authorization: 'Bearer ' + t } });
      if (!res.ok) return false;
      const body = await res.json();
      const owner = !!(body && body.isOwner === true);
      try { sessionStorage.setItem(CACHE, JSON.stringify({ tag, owner })); } catch (_) {}
      return owner;
    } catch (_) { return false; }
  }

  function addLink() {
    if (document.querySelector('[data-kylrx-platform-companies]')) return true;
    const anchor = document.querySelector('[data-kylrx-change-password]') || document.getElementById('logoutBtn') ||
      document.querySelector('.btn-logout-mini');
    if (!anchor) return false;
    const link = document.createElement('a');
    link.href = 'platform-companies.html';
    link.dataset.kylrxPlatformCompanies = '1';
    const icon = document.createElement('i');
    icon.setAttribute('data-lucide', 'building-2');
    if (anchor.classList.contains('nav-link')) {
      link.className = 'nav-link';
      const text = document.createElement('span');
      text.textContent = 'Companies';
      link.append(icon, text);
      const row = anchor.parentElement;
      if (row && row.classList.contains('nav-item')) {
        const item = document.createElement('div');
        item.className = row.className;
        item.appendChild(link);
        row.before(item);
      } else {
        anchor.before(link);
      }
    } else {
      link.className = anchor.className;
      link.title = 'Companies (platform owner)';
      link.setAttribute('aria-label', 'Companies (platform owner)');
      link.style.cssText = (anchor.getAttribute('style') || '') + ';display:inline-flex;align-items:center;justify-content:center;text-decoration:none;';
      link.appendChild(icon);
      anchor.before(link);
    }
    if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
    return true;
  }

  async function start() {
    if (/platform-companies\.html$/.test(location.pathname)) return;
    if (!(await isOwner())) return;
    if (addLink()) return;
    let tries = 0;
    const timer = setInterval(() => { if (addLink() || ++tries > 20) clearInterval(timer); }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
