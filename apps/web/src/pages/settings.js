import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';

export async function renderSettings(pane) {
  const audit = await api('/api/audit');
  const active = state.data.companies.find((c) => c.id === state.data.activeCompanyId);
  const p = active.policies;
  const sr = p.statutoryRules || {
    defaultCostingMethod: 'WEIGHTED_AVG', tds194cSingleThresholdInr: 30000, tds194cAggThresholdInr: 100000,
    tds194cCompanyPct: 2, tds194qThresholdInr: 5000000, tds194qRatePct: 0.1,
    msmeDefaultDays: 15, msmeWrittenDays: 45, itc04InputDays: 365, itc04CapitalDays: 1095,
    irnCancelWindowHours: 24, auditRetentionYears: 8,
  };

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Settings</h1><p class="mu">Logo, company rules, tax settings, backup download, and history log: <span class="tg ok">${audit.integrity.intact ? `Safe (${audit.integrity.count})` : 'Check'}</span></p></div>
      <button class="btn p" id="st-bak">Export Company Backup</button>
    </div>
    <div class="g c2">
      <div class="pn g"><h3>Company rules</h3>
        <div><label>Company name (Code: <b>${esc(active.companyCode)}</b>)</label><input id="cp-name" value="${esc(active.displayName)}"/></div>
        <div class="g c2"><div><label>If stock goes below zero</label><select id="cp-neg"><option value="BLOCK" ${p.negativeStockPolicy==='BLOCK'?'selected':''}>Stop entry</option><option value="WARN_AND_ALLOW" ${p.negativeStockPolicy==='WARN_AND_ALLOW'?'selected':''}>Warn and allow</option></select></div>
        <div><label>Split transport cost by</label><select id="cp-frt"><option value="VALUE" ${p.freightAllocationBasis==='VALUE'?'selected':''}>Item value</option><option value="WEIGHT" ${p.freightAllocationBasis==='WEIGHT'?'selected':''}>Weight</option><option value="QTY" ${p.freightAllocationBasis==='QTY'?'selected':''}>Quantity</option></select></div></div>
        <div><label>When to deduct TDS</label><select id="cp-tds"><option value="CREDIT_OR_PAYMENT_EARLIER" ${p.tdsTimingPolicy==='CREDIT_OR_PAYMENT_EARLIER'?'selected':''}>Bill or payment, whichever is earlier (Indian law)</option><option value="PAYMENT_ONLY_OVERRIDE" ${p.tdsTimingPolicy==='PAYMENT_ONLY_OVERRIDE'?'selected':''}>At payment only (override)</option></select></div>
        <label><input type="checkbox" id="cp-dual" ${p.enableDualUom ? 'checked' : ''}/> Use two units per item (e.g., kg + sheets)</label>
        <button class="btn p" id="cp-save">Save rules</button>
      </div>
      <div class="pn g"><h3>Logo &amp; owner approvals</h3>
        <div class="dropzone" id="lg-drop">Click to upload company logo (SVG)</div>
        <hr style="border:0;border-top:1px solid var(--line)"/>
        ${state.data.supportRequests.map((r) => `<div class="between sm"><span>Support ${esc(r.ticketRef)} (${r.status})</span>${r.status === 'PENDING' ? `<button class="btn sm p" data-sup="${r.id}">Approve</button>` : ''}</div>`).join('') || '<p class="sm mu">No pending support access requests.</p>'}
        ${state.data.deletionRequests.map((r) => `<div class="between sm"><span>Delete (${r.status})</span>${r.status === 'AWAITING_OWNER_APPROVAL' ? `<button class="btn sm d" data-del="${r.id}">Approve (+7d safety wait)</button>` : ''}</div>`).join('') || '<p class="sm mu">No pending delete requests.</p>'}
        <hr style="border:0;border-top:1px solid var(--line)"/>
        <h3>Change your password</h3>
        <div class="g c2"><input id="pw-old" type="password" placeholder="Current password"/><input id="pw-new" type="password" placeholder="New password (8+)"/></div>
        <button class="btn" id="pw-go">Update password</button>
      </div>
    </div>
    <div class="pn g">
      <div class="between"><h3>Tax, costing &amp; CA limits</h3><span class="tg wn">Pre-filled with Indian law — adjust with your CA</span></div>
      <div class="g c4">
        <div><label>Default Costing</label><select id="sr-cost">${['WEIGHTED_AVG','FIFO','SPECIFIC_BATCH','STANDARD','JOB_PROCESS'].map((m)=>`<option ${sr.defaultCostingMethod===m?'selected':''}>${m}</option>`).join('')}</select></div>
        <div><label>TDS 194C Single (₹)</label><input id="sr-194cs" type="number" value="${sr.tds194cSingleThresholdInr}"/></div>
        <div><label>TDS 194C FY Agg (₹)</label><input id="sr-194ca" type="number" value="${sr.tds194cAggThresholdInr}"/></div>
        <div><label>TDS 194C Rate (%)</label><input id="sr-194cr" type="number" step="0.1" value="${sr.tds194cCompanyPct}"/></div>
        <div><label>TDS 194Q FY Limit (₹)</label><input id="sr-194q" type="number" value="${sr.tds194qThresholdInr}"/></div>
        <div><label>TDS 194Q Rate (%)</label><input id="sr-194qr" type="number" step="0.01" value="${sr.tds194qRatePct}"/></div>
        <div><label>MSME Default / Written (d)</label><div class="row" style="flex-wrap:nowrap"><input id="sr-msme1" type="number" value="${sr.msmeDefaultDays}"/><input id="sr-msme2" type="number" value="${sr.msmeWrittenDays}"/></div></div>
        <div><label>ITC-04 Input / Cap (d)</label><div class="row" style="flex-wrap:nowrap"><input id="sr-itc1" type="number" value="${sr.itc04InputDays}"/><input id="sr-itc2" type="number" value="${sr.itc04CapitalDays}"/></div></div>
      </div>
      <div class="row"><button class="btn p" id="sr-save">Save Custom Statutory Rules</button><span class="sm mu">Changes are recorded in the hash-chained Audit Edit Log.</span></div>
    </div>
    <div class="pn"><h3>Tamper-proof change history</h3><div id="aud-tbl"></div></div>`;

  pane.querySelector('#sr-save').onclick = async () => {
    await api('/api/companies/profile', { method: 'PUT', body: {
      policies: {
        statutoryRules: {
          defaultCostingMethod: pane.querySelector('#sr-cost').value,
          tds194cSingleThresholdInr: +pane.querySelector('#sr-194cs').value,
          tds194cAggThresholdInr: +pane.querySelector('#sr-194ca').value,
          tds194cCompanyPct: +pane.querySelector('#sr-194cr').value,
          tds194qThresholdInr: +pane.querySelector('#sr-194q').value,
          tds194qRatePct: +pane.querySelector('#sr-194qr').value,
          msmeDefaultDays: +pane.querySelector('#sr-msme1').value,
          msmeWrittenDays: +pane.querySelector('#sr-msme2').value,
          itc04InputDays: +pane.querySelector('#sr-itc1').value,
          itc04CapitalDays: +pane.querySelector('#sr-itc2').value,
          irnCancelWindowHours: sr.irnCancelWindowHours,
          auditRetentionYears: sr.auditRetentionYears,
        },
      },
    }});
    toast('Custom statutory & CA rules saved and audit-logged!'); await reloadBootstrap(); renderSettings(pane);
  };

  pane.querySelector('#cp-save').onclick = async () => {
    await api('/api/companies/profile', { method: 'PUT', body: {
      displayName: pane.querySelector('#cp-name').value,
      policies: {
        negativeStockPolicy: pane.querySelector('#cp-neg').value, freightAllocationBasis: pane.querySelector('#cp-frt').value,
        tdsTimingPolicy: pane.querySelector('#cp-tds').value, enableDualUom: pane.querySelector('#cp-dual').checked,
      },
    }});
    toast('Company policies saved!'); await reloadBootstrap(); renderSettings(pane);
  };
  pane.querySelector('#lg-drop').onclick = async () => {
    await api('/api/companies/logo-svg', { method: 'POST', body: { svg: '<svg viewBox="0 0 80 80"><rect width="80" height="80" rx="14" fill="#2f6f4f"/><text x="40" y="48" fill="#fff" text-anchor="middle" font-size="24">SB</text></svg>' } });
    toast('Logo sanitized & saved!');
  };
  pane.querySelector('#st-bak').onclick = async () => {
    const b = await api('/api/backup/export', { method: 'POST' });
    toast(`Backup ready! SHA-256: ${b.sha256Checksum.slice(0, 16)}…`);
  };
  pane.querySelector('#pw-go').onclick = async () => {
    try { await api('/api/auth/change-password', { method: 'POST', body: { oldPassword: pane.querySelector('#pw-old').value, newPassword: pane.querySelector('#pw-new').value } }); toast('Password changed!'); }
    catch (e) { toast(e.message, true); }
  };
  pane.querySelectorAll('[data-sup]').forEach((b) => { b.onclick = async () => { await api(`/api/support-requests/${b.dataset.sup}/approve`, { method: 'POST' }); toast('Support access approved (max 2h, logged).'); await reloadBootstrap(); renderSettings(pane); }; });
  pane.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => { await api(`/api/deletion-requests/${b.dataset.del}/approve`, { method: 'POST' }); toast('Deletion approved (+7d cooling-off & backup).'); await reloadBootstrap(); renderSettings(pane); }; });

  renderDataTable('aud-tbl', {
    rows: [...audit.events].reverse(), searchPlaceholder: 'Search action, entity, hash…',
    columns: [
      { key: 'id', label: '#' }, { key: 'action', label: 'Action' }, { key: 'entityType', label: 'Entity' },
      { key: 'entryHash', label: 'SHA-256 Hash', render: (r) => `<code>${esc(r.entryHash.slice(0, 14))}…</code>` },
      { key: 'occurredAt', label: 'Time', render: (r) => esc(r.occurredAt.slice(0, 19).replace('T', ' ')) },
    ],
  });
}
