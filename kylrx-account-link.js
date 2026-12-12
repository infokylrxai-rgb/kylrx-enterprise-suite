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
