export function esc(val) {
  return String(val ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtInr(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast' + (isError ? ' err' : '');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 4200);
}

export function openModal(title, bodyHtml, onMount) {
  closeModal();
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.id = 'active-modal';
  bg.innerHTML = `<div class="modal"><div class="between"><h3>${esc(title)}</h3><button class="btn sm" data-close>Close</button></div>${bodyHtml}</div>`;
  bg.addEventListener('click', (e) => {
    if (e.target === bg || e.target.closest('[data-close]')) closeModal();
  });
  document.body.appendChild(bg);
  if (onMount) onMount(bg.querySelector('.modal'));
}

export function closeModal() {
  document.getElementById('active-modal')?.remove();
}

/** Reusable searchable DataTable with empty state. */
export function renderDataTable(containerId, { columns, rows, searchPlaceholder = 'Search…', emptyText = 'No records yet.' }) {
  const host = document.getElementById(containerId);
  if (!host) return;
  host.innerHTML = `
    <div class="between" style="margin-bottom:10px">
      <input data-q placeholder="${esc(searchPlaceholder)}" style="max-width:260px" />
      <span class="sm mu" data-count>${rows.length} rows</span>
    </div>
    <div style="overflow-x:auto"><table><thead><tr>${columns.map((c) => `<th class="${c.align || ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody data-body></tbody></table></div>`;
  const qEl = host.querySelector('[data-q]');
  const bodyEl = host.querySelector('[data-body]');
  const countEl = host.querySelector('[data-count]');
  const draw = () => {
    const q = qEl.value.trim().toLowerCase();
    const filtered = !q ? rows : rows.filter((r) => columns.some((c) => String(c.value ? c.value(r) : r[c.key] ?? '').toLowerCase().includes(q)));
    countEl.textContent = `${filtered.length} of ${rows.length}`;
    bodyEl.innerHTML = filtered.length
      ? filtered.map((r) => `<tr>${columns.map((c) => `<td class="${c.align || ''}">${c.render ? c.render(r) : esc(r[c.key] ?? '—')}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${columns.length}" class="empty">${esc(emptyText)}</td></tr>`;
  };
  qEl.addEventListener('input', draw);
  draw();
}
