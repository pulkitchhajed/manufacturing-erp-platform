import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, renderDataTable, toast } from '../components/ui.js';

export function renderHome(pane, navigate) {
  const d = state.data;
  const pl = d.statements.profitAndLoss;
  const chk = d.statements.checks;
  const hasItem = d.items.length > 0;
  const hasParty = d.parties.length > 0;
  const hasFlow = d.flows.length > 0;
  const hasDoc = d.documents.length > 0;
  const allDone = hasItem && hasParty && hasFlow && hasDoc;
  const pendingSup = d.supportRequests.filter((r) => r.status === 'PENDING').length;
  const pendingDel = d.deletionRequests.filter((r) => r.status === 'AWAITING_OWNER_APPROVAL').length;
  const waitingRuns = (d.flowRuns || []).filter((r) => r.status === 'WAITING_APPROVAL');

  pane.innerHTML = `
    <div class="hd">
      <div>
        <h1>Welcome, ${esc(d.user.fullName.split(' ')[0])}</h1>
        <p class="mu">Everything you buy, make, send out, and sell — made simple.</p>
      </div>
      <div class="row">
        <button class="btn p" id="h-flow">Design your flow (with previews)</button>
      </div>
    </div>

    ${!allDone ? `
    <div class="pn g">
      <div class="between">
        <div>
          <h3>Start here — 4 easy steps</h3>
          <p class="mu sm">Click each card in order. A green tick appears automatically when it's done.</p>
        </div>
        <span class="tg ok">${[hasItem, hasParty, hasFlow, hasDoc].filter(Boolean).length} of 4 done</span>
      </div>
      <div class="g c2">
        <button class="check-card ${hasItem ? 'done' : ''}" id="chk-1">
          <div class="check-dot">${hasItem ? '✓' : '1'}</div>
          <div><b>Add your items</b><div class="sm mu">Raw material, packing, or finished products you buy or sell.</div></div>
        </button>
        <button class="check-card ${hasParty ? 'done' : ''}" id="chk-2">
          <div class="check-dot">${hasParty ? '✓' : '2'}</div>
          <div><b>Add suppliers, customers &amp; vendors</b><div class="sm mu">Everyone you buy from, sell to, or send work outside to.</div></div>
        </button>
        <button class="check-card ${hasFlow ? 'done' : ''}" id="chk-3">
          <div class="check-dot">${hasFlow ? '✓' : '3'}</div>
          <div><b>Design your flow &amp; see every page</b><div class="sm mu">Pick your steps, fields, and menu names — with live previews.</div></div>
        </button>
        <button class="check-card ${hasDoc ? 'done' : ''}" id="chk-4">
          <div class="check-dot">${hasDoc ? '✓' : '4'}</div>
          <div><b>Record your first purchase</b><div class="sm mu">Order, receive with QR, check quality, and save the bill.</div></div>
        </button>
      </div>
    </div>` : ''}

    <div class="g c4">
      <div class="pn kpi"><span class="mu sm">Total sales</span><b>${fmtInr(pl.sales)}</b></div>
      <div class="pn kpi"><span class="mu sm">Gross profit</span><b>${fmtInr(pl.grossProfit)}</b></div>
      <div class="pn kpi"><span class="mu sm">QR labels created</span><b>${d.labels.length}</b></div>
      <div class="pn kpi"><span class="mu sm">Books check</span><b><span class="tg ${chk.debitsEqualCredits ? 'ok' : 'er'}">${chk.debitsEqualCredits ? 'All balanced' : 'Check books'}</span></b></div>
    </div>

    ${waitingRuns.length ? `
      <div class="pn g" style="border:1px solid #e7c27d;background:#fffbf0">
        <h3>Waiting for your approval (${waitingRuns.length})</h3>
        ${waitingRuns.map((wr) => `
          <div class="between" style="padding:8px 0;border-top:1px solid #f0e0bc">
            <div>
              <b>${esc(wr.flowName)}</b> <code class="sm">${esc(wr.id)}</code>
              <div class="sm mu">${(wr.pendingApprovals || []).map((a) => esc(a.message)).join(' · ') || 'Rule triggered approval'}</div>
            </div>
            <div class="row">
              <a class="btn sm" target="_blank" href="/api/flows/runs/${encodeURIComponent(wr.id)}/summary-html">View</a>
              <button class="btn sm p" data-fapp="${esc(wr.id)}">Approve</button>
              <button class="btn sm d" data-frej="${esc(wr.id)}">Reject</button>
            </div>
          </div>`).join('')}
      </div>` : ''}

    ${pendingSup || pendingDel ? `
      <div class="pn" style="border:1px solid #e7c27d;background:#fffbf0">
        <b>Action needed:</b> ${pendingSup} support request(s), ${pendingDel} delete request(s).
        <button class="btn sm" style="margin-left:10px" id="h-rev">Review</button>
      </div>` : ''}

    <div class="pn">
      <h3>Recent stock movement</h3>
      <p class="mu sm" style="margin-bottom:10px">Updates automatically every time material moves.</p>
      <div id="home-stages"></div>
    </div>`;

  pane.querySelector('#h-flow').onclick = () => navigate('flow');
  if (!allDone) {
    pane.querySelector('#chk-1').onclick = () => navigate('masters');
    pane.querySelector('#chk-2').onclick = () => navigate('masters');
    pane.querySelector('#chk-3').onclick = () => navigate('flow');
    pane.querySelector('#chk-4').onclick = () => navigate('buying');
  }
  const rev = pane.querySelector('#h-rev');
  if (rev) rev.onclick = () => navigate('settings');
  pane.querySelectorAll('[data-fapp]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/flows/runs/${b.dataset.fapp}/decide`, { method: 'POST', body: { decision: 'APPROVE' } });
        toast('Approved!'); await reloadBootstrap(); renderHome(pane, navigate);
      } catch (e) { toast(e.message, true); }
    };
  });
  pane.querySelectorAll('[data-frej]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api(`/api/flows/runs/${b.dataset.frej}/decide`, { method: 'POST', body: { decision: 'REJECT' } });
        toast('Rejected.'); await reloadBootstrap(); renderHome(pane, navigate);
      } catch (e) { toast(e.message, true); }
    };
  });

  renderDataTable('home-stages', {
    rows: [...d.stageMovements].reverse(),
    emptyText: 'Nothing has moved yet. Complete the 4 steps above to see live tracking here.',
    columns: [
      { key: 'toStage', label: 'Where it is', render: (r) => `<span class="tg ok">${esc(r.toStage.replace(/_/g, ' '))}</span>` },
      { key: 'batchCode', label: 'Batch' },
      { key: 'qty', label: 'Quantity', align: 'r' },
      { key: 'enteredAt', label: 'When', render: (r) => esc(r.enteredAt.slice(0, 16).replace('T', ' ')) },
    ],
  });
}
