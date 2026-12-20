import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';
import { openQrScanModal } from '../components/qr-modal.js';

export function renderJobWork(pane) {
  const steel = state.data.items.find((i) => i.sku === 'RM-ST-12') || state.data.items[0];
  const jws = state.data.parties.filter((p) => p.partyType === 'JOB_WORKER' || p.partyType === 'BOTH');
  if (!steel || jws.length === 0) {
    pane.innerHTML = `<div class="hd"><div><h1>Outsourced / Job Work (ITC-04)</h1></div></div><div class="pn empty">Add at least one <b>Item</b> and one <b>JOB_WORKER</b> party under <b>Masters &amp; UoM</b> first.</div>`;
    return;
  }
  pane.innerHTML = `
    <div class="hd"><div><h1>Outsourced / Job Work (ITC-04)</h1><p class="mu">All 5 subcontracting patterns · Printed outward Challan QR · Cost capitalization + TDS 194C</p></div></div>
    <div class="g c2">
      <div class="pn g"><h3>Dispatch to Job Worker</h3>
        <div><label>Pattern</label><select id="jw-pat"><option>STANDARD_OUT_RETURN</option><option>VENDOR_TO_VENDOR</option><option>OVERFLOW_SPLIT</option><option>VENDOR_SUPPLIED_MATL</option><option>SCRAP_RETAINED_OR_SOLD</option></select></div>
        <div><label>To Vendor</label><select id="jw-ven">${jws.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
        <div class="g c2"><div><label>Qty (kg)</label><input id="jw-qty" type="number" value="40"/></div><div><label>Scrap Mode</label><select id="jw-scr-mode"><option>RETURN_TO_FACTORY</option><option>KEEP_FREE</option><option>DEDUCT_OR_SELL</option></select></div></div>
        <button class="btn p" id="jw-out">Scan Material QR &amp; Issue Challan</button>
      </div>
      <div class="pn g"><h3>Receive Return (Scan Printed Challan QR)</h3>
        <div><label>Challan QR</label><input id="jw-ret-qr" value="${esc(state.lastChallan?.challan?.challanQrCode || '')}"/></div>
        <div class="g c2"><div><label>Service Charge (₹)</label><input id="jw-chg" type="number" value="1200"/></div><div><label>Scrap Deducted (₹)</label><input id="jw-scr" type="number" value="200"/></div></div>
        <button class="btn p" id="jw-in">Receive &amp; Capitalize Cost (TDS 194C)</button>
      </div>
    </div>
    <div class="pn"><h3>ITC-04 Challans</h3><div id="jw-table"></div></div>`;

  pane.querySelector('#jw-out').onclick = () => {
    openQrScanModal({
      title: 'Dispatch Job Work (QR + Qty)',
      defaultQr: state.lastGrn?.label?.qrPayload || '',
      defaultQty: +pane.querySelector('#jw-qty').value,
      onConfirm: async (proof) => {
        state.lastChallan = await api('/api/job-work/dispatch', {
          method: 'POST',
          body: {
            pattern: pane.querySelector('#jw-pat').value, toVendorPartyId: pane.querySelector('#jw-ven').value,
            itemId: steel.id, batchCode: 'B-2611-04', qty: proof.typedQty, unitCost: 105.1, materialType: 'INPUT',
            scrapMode: pane.querySelector('#jw-scr-mode').value, ...proof,
          },
        });
        toast(`Issued ${state.lastChallan.document.docNumber} · Challan QR: ${state.lastChallan.challan.challanQrCode}`);
        await reloadBootstrap(); renderJobWork(pane);
      },
    });
  };
  pane.querySelector('#jw-in').onclick = async () => {
    if (!state.lastChallan) return toast('Issue a Job Work challan first.', true);
    try {
      await api('/api/job-work/receive', {
        method: 'POST',
        body: {
          challanId: state.lastChallan.challan.id, returnedQty: +pane.querySelector('#jw-qty').value || 40,
          processingCharge: +pane.querySelector('#jw-chg').value, gstOnServicePct: 12, tds194cPct: 2,
          scrapDeductedByVendor: +pane.querySelector('#jw-scr').value, scannedChallanQr: pane.querySelector('#jw-ret-qr').value.trim(),
        },
      });
      toast('Job Work returned, cost capitalized & TDS 194C posted!');
      await reloadBootstrap(); renderJobWork(pane);
    } catch (e) { toast(e.message, true); }
  };

  renderDataTable('jw-table', {
    rows: state.data.jobWorkChallans,
    emptyText: 'No job work challans yet.',
    columns: [
      { key: 'pattern', label: 'Pattern' },
      { key: 'challanQrCode', label: 'Challan QR', render: (r) => `<code>${esc(r.challanQrCode)}</code>` },
      { key: 'itc04DueDate', label: 'ITC-04 Due' },
      { key: 'sentQty', label: 'Sent / Ret', align: 'r', render: (r) => `${r.sentQty} / ${r.returnedQty}` },
      { key: 'status', label: 'Status', render: (r) => `<span class="tg ${r.status === 'CLOSED' ? 'ok' : 'wn'}">${esc(r.status)}</span>` },
    ],
  });
}
