/* Shared state registries and small UI helpers (no dependencies). */
(function () {
  const Reg = { actions: {}, forms: {}, inputs: {}, keys: {} };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Escape first, THEN turn urls into links, so user text can never inject HTML. */
  const richText = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g,
    (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

  const uuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  // ---------- avatars ----------
  const PAL = [['#6366f1', '#a855f7'], ['#ec4899', '#f97316'], ['#0ea5e9', '#22c55e'], ['#f43f5e', '#f59e0b'], ['#8b5cf6', '#06b6d4'], ['#14b8a6', '#6366f1']];
  function avatar(name, id, size = 44, opts = {}) {
    const [c1, c2] = PAL[Math.abs(Number(id) || 0) % PAL.length];
    const words = String(name || '?').trim().split(/\s+/);
    const initials = (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
    return `<div class="avatar ${opts.group ? 'group' : ''}" style="--s:${size}px;--c1:${c1};--c2:${c2}"><span>${esc(initials)}</span>${opts.online ? '<i class="dot"></i>' : ''}</div>`;
  }

  // ---------- time ----------
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const fmtTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); };
  function dayLabel(iso) {
    const d = new Date(iso), now = new Date(), y = new Date(now.getTime() - 86400000);
    if (isNaN(d)) return '';
    if (sameDay(d, now)) return 'Today';
    if (sameDay(d, y)) return 'Yesterday';
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }
  function listTime(iso) {
    const d = new Date(iso), now = new Date();
    if (isNaN(d)) return '';
    if (sameDay(d, now)) return fmtTime(iso);
    if (sameDay(d, new Date(now.getTime() - 86400000))) return 'Yesterday';
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  }
  function lastSeen(iso) {
    if (!iso) return 'offline';
    const d = new Date(iso); if (isNaN(d)) return 'offline';
    const mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'last seen just now';
    if (mins < 60) return `last seen ${mins} min ago`;
    const label = dayLabel(iso).toLowerCase();
    return `last seen ${label === 'today' ? 'today' : label} at ${fmtTime(iso)}`;
  }

  // ---------- toasts & modals ----------
  function toast(msg, type = 'info', ms = 3600, onClick) {
    const root = document.getElementById('toasts'); if (!root) return;
    const ico = { success: '✅', error: '⚠️', warn: '🔔', info: '💬' }[type] || '💬';
    const el = document.createElement('div');
    el.className = 'toast ' + type + (onClick ? ' click' : '');
    el.innerHTML = `<span>${ico}</span><span>${esc(msg)}</span>`;
    if (onClick) el.addEventListener('click', () => { onClick(); el.remove(); });
    root.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 320); }, ms);
  }
  function modal(html, opts = {}) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="backdrop" data-action="modal-backdrop"><div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <button class="modal-x" data-action="close-modal" aria-label="Close">✕</button>${html}</div></div>`;
    return root.querySelector('.modal');
  }
  function closeModal() {
    const root = document.getElementById('modal-root');
    if (root && root.innerHTML) { root.innerHTML = ''; if (window.Reg && Reg.onModalClose) Reg.onModalClose(); }
  }
  const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  window.Reg = Reg;
  window.UI = { esc, richText, uuid, avatar, fmtTime, dayLabel, listTime, lastSeen, sameDay, toast, modal, closeModal, debounce, formData };
})();
