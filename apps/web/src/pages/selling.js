import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, renderDataTable, toast } from '../components/ui.js';

export function renderSelling(pane) {
  const box = state.data.items.find((i) => i.sku === 'FG-BX-L') || state.data.items[0];
  const custs = state.data.parties.filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH');
  if (!box || custs.length === 0) {
    pane.innerHTML = `<div class="hd"><div><h1>Make &amp; sell</h1></div></div><div class="pn empty">First add at least one <b>Item</b> and one <b>Customer</b> in <b>Items &amp; contacts</b>.</div>`;
    return;
  }
  const docs = state.data.documents.filter((d) => ['SALES_ORDER', 'TAX_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE'].includes(d.docType));

  pane.innerHTML = `
    <div class="hd"><div><h1>Make &amp; sell</h1><p class="mu">Record finished goods, take customer orders, create GST bills, and share on WhatsApp.</p></div></div>
    <div class="g c2">
      <div class="pn g"><h3>Record finished production</h3>
        <p class="sm mu">Logs good output and calculates extra material loss automatically.</p>
        <button class="btn" id="pr-btn">Save production output</button>
        <hr style="border:0;border-top:1px solid var(--line)"/>
        <h3>Adjust a bill (Credit / Debit note)</h3>
        <div class="g c2"><div><label>Note type</label><select id="cn-type"><option value="CREDIT_NOTE">Credit note (reduce bill)</option><option value="DEBIT_NOTE">Debit note (add to bill)</option></select></div><div><label>Amount before GST (₹)</label><input id="cn-amt" type="number" value="500"/></div></div>
        <div><label>Reason</label><input id="cn-rsn" value="Rate/shortage adjustment"/></div>
        <button class="btn" id="cn-btn">Create note</button>
      </div>
      <div class="pn g"><h3>Customer order &amp; GST bill</h3>
        <div><label>Customer</label><select id="s-cust">${custs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
        <div class="g c2"><div><label>Quantity</label><input id="s-qty" type="number" value="30"/></div><div><label>Rate (₹)</label><input id="s-rate" type="number" value="500"/></div></div>
        <div class="row"><button class="btn" id="so-btn">Save customer order</button><button class="btn p" id="inv-btn">Create GST invoice</button></div>
        ${state.lastInvoice ? `<div class="row"><a class="btn" target="_blank" href="${state.lastInvoice.shareLinks.pdfDownloadUrl}">Preview / Print PDF</a><a class="btn p" target="_blank" href="${state.lastInvoice.shareLinks.whatsappRedirectUrl}">Share on WhatsApp</a></div>` : ''}
      </div>
    </div>
    <div class="pn"><h3>Recent sales &amp; notes</h3><div id="s-docs"></div></div>`;

  pane.querySelector('#pr-btn').onclick = async () => {
    const r = await api('/api/production/output', { method: 'POST', body: { stdMaterialQty: 80, allowedNormalLossPct: 2, actualUsedQty: 82, steelUnitCost: 105.1, outputBoxes: 40, costPerBox: 354 } });
    toast(`Output posted! Abnormal loss: ${fmtInr(r.loss.abnormalLossInr)}`); await reloadBootstrap(); renderSelling(pane);
  };
  pane.querySelector('#so-btn').onclick = async () => {
    const so = await api('/api/sales-orders', { method: 'POST', body: { partyId: pane.querySelector('#s-cust').value, itemId: box.id, qty: +pane.querySelector('#s-qty').value, rate: +pane.querySelector('#s-rate').value } });
    toast(`Created ${so.docNumber}`); await reloadBootstrap(); renderSelling(pane);
  };
  pane.querySelector('#inv-btn').onclick = async () => {
    state.lastInvoice = await api('/api/invoices', { method: 'POST', body: { partyId: pane.querySelector('#s-cust').value, itemId: box.id, qty: +pane.querySelector('#s-qty').value, saleRate: +pane.querySelector('#s-rate').value, costPerUnit: 354, gstRatePct: 18, generateIrn: true } });
    toast(`Invoice ${state.lastInvoice.invoice.docNumber} issued (${fmtInr(state.lastInvoice.invoice.grandTotal)})`);
    await reloadBootstrap(); renderSelling(pane);
  };
  pane.querySelector('#cn-btn').onclick = async () => {
    const r = await api('/api/credit-debit-notes', { method: 'POST', body: { noteType: pane.querySelector('#cn-type').value, partyId: pane.querySelector('#s-cust').value, taxableAmount: +pane.querySelector('#cn-amt').value, gstRatePct: 18, reason: pane.querySelector('#cn-rsn').value } });
    toast(`${r.note.docNumber} posted!`); await reloadBootstrap(); renderSelling(pane);
  };

  renderDataTable('s-docs', {
    rows: [...docs].reverse(),
    emptyText: 'No sales documents yet.',
    columns: [
      { key: 'docType', label: 'Type' }, { key: 'docNumber', label: 'Number' },
      { key: 'grandTotal', label: 'Total', align: 'r', render: (r) => fmtInr(r.grandTotal) },
      { key: 'paidAmount', label: 'Paid', align: 'r', render: (r) => fmtInr(r.paidAmount) },
      { key: 'status', label: 'Status', render: (r) => `<span class="tg ok">${esc(r.status)}</span>` },
    ],
  });
}
