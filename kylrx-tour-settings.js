/*
 * The "Guided tours" switch on the Settings pages (admin, HR, manager) and on the Change password
 * page (every role; employees have no Settings page). It draws into any element marked
 * data-kylrx-tour-settings:
 *
 *   Show guided tours  [on/off]   off: no tour starts by itself and the Tour button is hidden
 *   Show all tours again          forgets which tours were finished, so each shows on its next visit
 *
 * The choice is kept on the server (/api/tours), per person, so it follows them to every device
 * and survives signing out. Text is built with textContent only.
 */
(function () {
  'use strict';

  const css = `
  .ktset{border:1px solid var(--k-border,#e2e8f0);border-radius:14px;padding:18px 20px;background:var(--k-surface,#fff);color:var(--k-text,#111);margin:16px 0;font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  .ktset h2{font-size:16px;font-weight:700;margin:0 0 4px;color:var(--k-text,#111)}
  .ktset p{margin:0 0 12px;color:var(--k-text-2,#475569)}
  .ktset-row{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
  .ktset-label{font-weight:600}
  .ktset-switch{position:relative;width:46px;height:26px;border-radius:999px;border:1px solid var(--k-border,#cbd5e1);background:var(--k-border,#cbd5e1);cursor:pointer;padding:0;flex:none;transition:background .15s ease}
  .ktset-switch::after{content:"";position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:50%;background:var(--k-on-accent,#fff);box-shadow:0 1px 3px rgba(0,0,0,.3);transition:left .15s ease}
  .ktset-switch[aria-checked="true"]{background:var(--k-accent,#2563EB);border-color:var(--k-accent,#2563EB)}
  .ktset-switch[aria-checked="true"]::after{left:22px}
  .ktset-switch:disabled{opacity:.55;cursor:not-allowed}
  .ktset-switch:focus-visible,.ktset-again:focus-visible{outline:none;box-shadow:var(--k-focus,0 0 0 3px #93C5FD)}
  .ktset-again{margin-top:12px;border:1px solid var(--k-border,#cbd5e1);background:transparent;color:var(--k-text,#111);border-radius:9px;padding:7px 14px;font-size:13px;font-weight:600;font-family:inherit;cursor:pointer}
  .ktset-again:disabled{opacity:.55;cursor:not-allowed}
  .ktset-msg{font-size:13px;margin-top:10px;color:var(--k-muted,#64748b);min-height:1em}
  @media (prefers-reduced-motion: reduce){.ktset-switch,.ktset-switch::after{transition:none}}`;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  async function authHeader() {
    let token = null;
    try { token = localStorage.getItem('hr_access_token'); } catch (_) {}
    if (!token) {
      try {
        const { auth } = await import('./firebase-config.js');
        if (auth && auth.currentUser) token = await auth.currentUser.getIdToken();
      } catch (_) {}
    }
    return token ? { Authorization: 'Bearer ' + token } : null;
  }
  async function api(path, body) {
    const headers = await authHeader();
    if (!headers) throw new Error('Sign in first.');
    const res = await fetch(path, body === undefined ? { headers } : {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.success === false) throw new Error(out.error || 'The server did not answer.');
    return out;
  }

  function draw(host) {
    if (host.dataset.ktsetDrawn) return;
    host.dataset.ktsetDrawn = '1';
    const box = el('section', 'ktset');
    box.setAttribute('aria-labelledby', 'ktset-title');
    const h = el('h2', null, 'Guided tours'); h.id = 'ktset-title';
    const p = el('p', null, 'Short walkthroughs that show what each page does, the first time you open it.');
    const row = el('div', 'ktset-row');
    const label = el('span', 'ktset-label', 'Show guided tours'); label.id = 'ktset-label';
    const sw = el('button', 'ktset-switch');
    sw.type = 'button';
    sw.id = 'ktsetSwitch';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-labelledby', 'ktset-label');
    sw.setAttribute('aria-checked', 'true');
    sw.disabled = true;
    row.append(label, sw);
    const again = el('button', 'ktset-again', 'Show all tours again');
    again.type = 'button';
    again.id = 'ktsetAgain';
    again.disabled = true;
    const msg = el('div', 'ktset-msg', 'Loading…');
    msg.setAttribute('role', 'status');
    msg.setAttribute('aria-live', 'polite');
    box.append(h, p, row, again, msg);
    host.appendChild(box);

    const set = (on) => {
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
      again.disabled = !on;
      if (window.KylrxTour && typeof window.KylrxTour.setEnabled === 'function') window.KylrxTour.setEnabled(on);
    };

    api('/api/tours').then((out) => {
      set(out.enabled !== false);
      sw.disabled = false;
      msg.textContent = '';
    }).catch((err) => { msg.textContent = 'Could not load your setting: ' + err.message; });

    sw.addEventListener('click', async () => {
      const on = sw.getAttribute('aria-checked') !== 'true';
      sw.disabled = true;
      try {
        await api('/api/tours/settings', { enabled: on });
        set(on);
        msg.textContent = on ? 'Tours are on. The Tour button is back at the bottom of each page.' : 'Tours are off. No tour will start by itself.';
      } catch (err) {
        msg.textContent = 'Not saved: ' + err.message;
      } finally { sw.disabled = false; }
    });

    again.addEventListener('click', async () => {
      again.disabled = true;
      try {
        await api('/api/tours/reset', {});
        msg.textContent = 'Done. Each page shows its tour again the next time you open it.';
      } catch (err) {
        msg.textContent = 'Not saved: ' + err.message;
      } finally { again.disabled = sw.getAttribute('aria-checked') !== 'true'; }
    });
  }

  function boot() {
    const hosts = document.querySelectorAll('[data-kylrx-tour-settings]');
    if (!hosts.length) return;
    if (!document.getElementById('ktset-style')) { const s = el('style'); s.id = 'ktset-style'; s.textContent = css; document.head.appendChild(s); }
    hosts.forEach(draw);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
