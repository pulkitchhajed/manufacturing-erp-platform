import { api, reloadBootstrap } from '../api.js';
import { esc, openModal, closeModal, renderDataTable, toast } from '../components/ui.js';

export async function renderTeam(pane) {
  const [users, sessions] = await Promise.all([api('/api/users'), api('/api/auth/sessions')]);
  pane.innerHTML = `
    <div class="hd">
      <div><h1>Team, External CA &amp; Active Sessions</h1><p class="mu">Unlimited seats at free launch · Unique name/email per company · Immutable Tenant Owner</p></div>
      <button class="btn p" id="tm-add">+ Add User / External CA</button>
    </div>
    <div class="pn"><h3>Users &amp; Permissions</h3><div id="tm-users"></div></div>
    <div class="pn"><h3>Active Sessions</h3><div id="tm-sess"></div></div>`;

  renderDataTable('tm-users', {
    rows: users, searchPlaceholder: 'Search user, email, role…',
    columns: [
      { key: 'fullName', label: 'Name' }, { key: 'email', label: 'Email' },
      { key: 'roleName', label: 'Role' },
      { key: 'scopeType', label: 'Scope', render: (r) => `<span class="tg">${esc(r.scopeType)}</span>` },
      { key: 'hiddenFields', label: 'Masked Fields', render: (r) => (r.hiddenFields || []).join(', ') || 'None' },
      { key: 'status', label: 'Status', render: (r) => `<span class="tg ${r.status === 'ACTIVE' ? 'ok' : 'er'}">${esc(r.status)}</span>` },
      { key: 'id', label: 'Actions', render: (r) => r.scopeType !== 'TENANT_OWNER' && r.status === 'ACTIVE' ? `<div class="row"><button class="btn sm" data-edit="${r.id}">RBAC</button><button class="btn sm d" data-dis="${r.id}">Disable</button></div>` : '—' },
    ],
  });
  pane.querySelectorAll('[data-edit]').forEach((b) => {
    b.onclick = () => {
      const target = users.find((u) => u.id === b.dataset.edit);
      if (!target) return;
      const mods = ['PO', 'GRN', 'QC', 'BILL', 'STOCK', 'PRODUCTION', 'JOB_WORK', 'INVOICE', 'ACCOUNTS', 'REPORTS', 'FLOW', 'USERS', 'COMPANY', 'AUDIT'];
      const acts = ['VIEW', 'CREATE', 'EDIT', 'APPROVE', 'AMEND', 'EXPORT', 'QR_OVERRIDE'];
      openModal(`RBAC Matrix — ${target.fullName}`, `
        <div style="overflow-x:auto"><table><thead><tr><th>Module</th>${acts.map((a) => `<th>${a}</th>`).join('')}</tr></thead>
        <tbody>${mods.map((m) => `<tr><td><b>${m}</b></td>${acts.map((a) => `<td><input type="checkbox" data-m="${m}" data-a="${a}" ${(target.actions?.[m] || target.actions?.['*'] || []).includes(a) ? 'checked' : ''}/></td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <div><label>Server-Masked Hidden Fields (comma sep)</label><input id="ed-hid" value="${esc((target.hiddenFields || []).join(', '))}"/></div>
        <button class="btn p" id="ed-save">Save RBAC Matrix</button>`, (m) => {
        m.querySelector('#ed-save').onclick = async () => {
          const actions = {};
          m.querySelectorAll('input[data-m]:checked').forEach((chk) => {
            const mod = chk.dataset.m;
            actions[mod] = actions[mod] || [];
            actions[mod].push(chk.dataset.a);
          });
          await api(`/api/users/${target.id}`, {
            method: 'PUT',
            body: { actions, hiddenFields: m.querySelector('#ed-hid').value.split(',').map((s) => s.trim()).filter(Boolean) },
          });
          toast('RBAC matrix saved!'); closeModal(); renderTeam(pane);
        };
      });
    };
  });
  pane.querySelectorAll('[data-dis]').forEach((b) => {
    b.onclick = async () => {
      try { await api(`/api/users/${b.dataset.dis}/disable`, { method: 'POST' }); toast('User disabled & sessions killed!'); await reloadBootstrap(); renderTeam(pane); }
      catch (e) { toast(e.message, true); }
    };
  });

  renderDataTable('tm-sess', {
    rows: sessions, emptyText: 'No active sessions.',
    columns: [
      { key: 'clientType', label: 'Client' }, { key: 'ip', label: 'IP' },
      { key: 'lastActiveAt', label: 'Last Active', render: (r) => esc(r.lastActiveAt.slice(0, 19).replace('T', ' ')) },
      { key: 'id', label: 'Action', render: (r) => `<button class="btn sm d" data-rev="${r.id}">End Session</button>` },
    ],
  });
  pane.querySelectorAll('[data-rev]').forEach((b) => {
    b.onclick = async () => { await api(`/api/auth/sessions/${b.dataset.rev}/revoke`, { method: 'POST' }); toast('Session revoked.'); renderTeam(pane); };
  });

  pane.querySelector('#tm-add').onclick = () => openModal('Add User / External CA', `
    <div class="g c2"><div><label>Full Name (unique in company)</label><input id="u-name"/></div><div><label>Email</label><input id="u-email"/></div></div>
    <div class="g c2"><div><label>Role</label><input id="u-role" value="Store Keeper"/></div><div><label>Scope</label><select id="u-scope"><option>COMPANY_USER</option><option>EXTERNAL_CA</option></select></div></div>
    <div><label>Password (8+ chars)</label><input id="u-pwd" type="password" value="TempPass@2026"/></div>
    <div><label>Server-Masked Hidden Fields (comma sep)</label><input id="u-hid" value="purchase_rate, bankDetails, margin"/></div>
    <button class="btn p" id="u-save">Create Login</button>`, (m) => {
    m.querySelector('#u-save').onclick = async () => {
      try {
        await api('/api/users', { method: 'POST', body: {
          fullName: m.querySelector('#u-name').value, email: m.querySelector('#u-email').value,
          roleName: m.querySelector('#u-role').value, scopeType: m.querySelector('#u-scope').value,
          password: m.querySelector('#u-pwd').value, hiddenFields: m.querySelector('#u-hid').value.split(',').map((s) => s.trim()).filter(Boolean),
        }});
        toast('User created!'); closeModal(); renderTeam(pane);
      } catch (e) { toast(e.message, true); }
    };
  });
}
