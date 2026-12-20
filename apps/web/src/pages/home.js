import { state } from '../api.js';
import { esc, fmtInr, renderDataTable } from '../components/ui.js';

export function renderHome(pane, navigate) {
  const d = state.data;
  const pl = d.statements.profitAndLoss;
  const chk = d.statements.checks;
  const pendingSup = d.supportRequests.filter((r) => r.status === 'PENDING').length;
  const pendingDel = d.deletionRequests.filter((r) => r.status === 'AWAITING_OWNER_APPROVAL').length;
  const openJw = d.jobWorkChallans.filter((c) => c.status !== 'CLOSED').length;

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Good morning, ${esc(d.user.fullName.split(' ')[0])}</h1><p class="mu">PRD v4.0 Production Workspace · Multi-entity · Mandatory QR + Typed Qty</p></div>
      <div class="row">
        <button class="btn" id="h-setup">+ Add Entity</button>
        <button class="btn p" id="h-flow">Open Flow Designer</button>
      </div>
    </div>
    <div class="g c4">
      <div class="pn kpi"><span class="mu sm">Sales Revenue</span><b>${fmtInr(pl.sales)}</b></div>
      <div class="pn kpi"><span class="mu sm">Gross Profit</span><b>${fmtInr(pl.grossProfit)}</b></div>
      <div class="pn kpi"><span class="mu sm">Active QR Labels / Open JW</span><b>${d.labels.length} / ${openJw}</b></div>
      <div class="pn kpi"><span class="mu sm">Ledger Invariant</span><b><span class="tg ${chk.debitsEqualCredits ? 'ok' : 'er'}">${chk.debitsEqualCredits ? 'Dr = Cr OK' : 'MISMATCH'}</span></b></div>
    </div>
    ${pendingSup || pendingDel ? `
      <div class="pn" style="border:1px solid #e7c27d;background:#fffbf0">
        <b>Owner Approval Needed:</b> ${pendingSup} support access request(s), ${pendingDel} deletion request(s).
        <button class="btn sm" style="margin-left:10px" id="h-rev">Review in Settings</button>
      </div>` : ''}
    <div class="pn">
      <h3>Live Stage-Wise Goods Tracker</h3>
      <p class="mu sm" style="margin-bottom:10px">Derived directly from posted documents &amp; QR-verified movements (never typed manually).</p>
      <div id="home-stages"></div>
    </div>`;

  pane.querySelector('#h-setup').onclick = () => navigate('setup');
  pane.querySelector('#h-flow').onclick = () => navigate('flow');
  const rev = pane.querySelector('#h-rev');
  if (rev) rev.onclick = () => navigate('settings');

  renderDataTable('home-stages', {
    rows: [...d.stageMovements].reverse(),
    emptyText: 'No stock movements yet — create a GRN under Buying to see live stage tracking.',
    columns: [
      { key: 'toStage', label: 'Stage', render: (r) => `<span class="tg ok">${esc(r.toStage)}</span>` },
      { key: 'batchCode', label: 'Batch' },
      { key: 'qty', label: 'Qty', align: 'r' },
      { key: 'enteredAt', label: 'Time', render: (r) => esc(r.enteredAt.slice(0, 19).replace('T', ' ')) },
    ],
  });
}
