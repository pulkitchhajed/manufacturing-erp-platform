import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, toast, renderDataTable } from '../components/ui.js';
import { openQrScanModal } from '../components/qr-modal.js';

export function renderBuying(pane) {
  const items = state.data.items;
  const sups = state.data.parties.filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH');
  if (items.length === 0 || sups.length === 0) {
    pane.innerHTML = `<div class="hd"><div><h1>Buy materials</h1></div></div><div class="pn empty">First add at least one <b>Item</b> and one <b>Supplier</b> in <b>Items &amp; contacts</b>.</div>`;
    return;
  }
  const pos = state.data.documents.filter((d) => ['PURCHASE_ORDER', 'GRN', 'PURCHASE_BILL'].includes(d.docType));

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Buy materials</h1><p class="mu">Order from a supplier, receive items with QR, check quality, and save the bill.</p></div>
      <a class="btn" target="_blank" href="/api/labels/a4-grid?cols=3">Print A4 QR Sheet</a>
    </div>
    <div class="g c2">
      <div class="pn g">
        <h3>1. Order from supplier</h3>
        <div class="g c2"><div><label>Supplier</label><select id="po-sup">${sups.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
        <div><label>Item</label><select id="po-item">${items.map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></div></div>
        <div class="g c2"><div><label>Quantity</label><input id="po-qty" type="number" value="5000"/></div><div><label>Rate (₹)</label><input id="po-rate" type="number" value="100"/></div></div>
        <button class="btn" id="po-btn">Save order</button>
        <hr style="border:0;border-top:1px solid var(--line)"/>
        <h3>2. Receive goods &amp; create QR label</h3>
        <div class="g c3"><div><label>Received qty</label><input id="g-qty" type="number" value="98"/></div><div><label>Rate (₹)</label><input id="g-rate" type="number" value="100"/></div><div><label>Batch number</label><input id="g-batch" value="B-2611-04"/></div></div>
        <button class="btn p" id="g-btn">Receive &amp; print QR label</button>
        ${state.lastGrn ? `<div class="sm"><span class="tg ok">QR ready</span> <code>${esc(state.lastGrn.label.qrPayload)}</code></div><pre class="code">${esc(state.lastGrn.zpl)}</pre>` : ''}
      </div>
      <div class="pn g">
        <h3>3. Quality check (scan QR &amp; count)</h3>
        <div class="g c2"><div><label>Good qty</label><input id="q-acc" type="number" value="96"/></div><div><label>Rejected qty</label><input id="q-rej" type="number" value="2"/></div></div>
        <button class="btn p" id="q-btn">Scan QR &amp; finish check</button>
        <hr style="border:0;border-top:1px solid var(--line)"/>
        <h3>4. Enter supplier bill &amp; transport cost</h3>
        <p class="sm mu">Automatically blocks billing more than you actually received.</p>
        <div class="g c2"><div><label>Qty on bill</label><input id="b-qty" type="number" value="98"/></div><div><label>Transport bill (₹)</label><input id="b-frt" type="number" value="500"/></div></div>
        <div class="row"><button class="btn" id="b-btn">Save supplier bill</button><button class="btn" id="f-btn">Add transport cost</button></div>
      </div>
    </div>
    <div class="pn"><h3>Recent purchase records</h3><div id="buy-docs"></div></div>`;

  pane.querySelector('#po-btn').onclick = async () => {
    try {
      const po = await api('/api/po', { method: 'POST', body: { partyId: pane.querySelector('#po-sup').value, lines: [{ itemId: pane.querySelector('#po-item').value, qty: +pane.querySelector('#po-qty').value, rate: +pane.querySelector('#po-rate').value, gstRatePct: 18 }] } });
      toast(`${po.docNumber} created (${po.status})`); await reloadBootstrap(); renderBuying(pane);
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#g-btn').onclick = async () => {
    try {
      state.lastGrn = await api('/api/grn', { method: 'POST', body: { partyId: pane.querySelector('#po-sup').value, itemId: pane.querySelector('#po-item').value, receivedQty: +pane.querySelector('#g-qty').value, unitRate: +pane.querySelector('#g-rate').value, batchCode: pane.querySelector('#g-batch').value } });
      toast(`GRN ${state.lastGrn.grn.docNumber} posted to QC_HOLD + QR minted!`); await reloadBootstrap(); renderBuying(pane);
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#q-btn').onclick = () => {
    if (!state.lastGrn) return toast('Create a GRN first.', true);
    const acc = +pane.querySelector('#q-acc').value;
    const rej = +pane.querySelector('#q-rej').value;
    openQrScanModal({
      title: 'Partial QC Verification',
      defaultQr: state.lastGrn.label.qrPayload,
      defaultQty: acc + rej,
      onConfirm: async (proof) => {
        await api('/api/qc/decide', { method: 'POST', body: { grnId: state.lastGrn.grn.id, acceptedQty: acc, rejectedQty: rej, ...proof } });
        toast('Partial QC verified & posted!'); await reloadBootstrap(); renderBuying(pane);
      },
    });
  };
  pane.querySelector('#b-btn').onclick = async () => {
    if (!state.lastGrn) return toast('Create a GRN first.', true);
    try {
      const r = await api('/api/bills', { method: 'POST', body: { grnId: state.lastGrn.grn.id, billedQty: +pane.querySelector('#b-qty').value, unitRate: +pane.querySelector('#g-rate').value, gstRatePct: 18, tdsRatePct: 0.1 } });
      toast(`Bill ${r.bill.docNumber} posted (${fmtInr(r.bill.grandTotal)}) · MSME due ${r.msme?.dueDateIso}`);
      await reloadBootstrap(); renderBuying(pane);
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#f-btn').onclick = async () => {
    if (!state.lastGrn) return toast('Create a GRN first.', true);
    try {
      const r = await api('/api/bills/freight', { method: 'POST', body: { grnId: state.lastGrn.grn.id, freightBill: +pane.querySelector('#b-frt').value, gtaRcm5Pct: true } });
      toast(`Landed cost: ₹${r.displayUnitCost}/kg (RCM GST ₹${r.rcmGst})`); await reloadBootstrap(); renderBuying(pane);
    } catch (e) { toast(e.message, true); }
  };

  renderDataTable('buy-docs', {
    rows: [...pos].reverse(),
    emptyText: 'No purchase documents yet.',
    columns: [
      { key: 'docType', label: 'Type' }, { key: 'docNumber', label: 'Number' },
      { key: 'status', label: 'Status', render: (r) => `<span class="tg ok">${esc(r.status)}</span>` },
      { key: 'grandTotal', label: 'Total', align: 'r', render: (r) => fmtInr(r.grandTotal) },
    ],
  });
}
