import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';
import { openQrScanModal } from '../components/qr-modal.js';

export function renderJobWork(pane) {
  const steel = state.data.items.find((i) => i.sku === 'RM-ST-12') || state.data.items[0];
  const jws = state.data.parties.filter((p) => p.partyType === 'JOB_WORKER' || p.partyType === 'BOTH');
  if (!steel || jws.length === 0) {
    pane.innerHTML = `<div class="hd"><div><h1>Work done outside</h1></div></div><div class="pn empty">First add at least one <b>Item</b> and one <b>Job worker</b> vendor in <b>Items &amp; contacts</b>.</div>`;
    return;
  }
  pane.innerHTML = `
    <div class="hd"><div><h1>Work done outside</h1><p class="mu">Track material sent to outside vendors and confirm with the printed challan QR when it returns.</p></div></div>
    <div class="g c2">
      <div class="pn g"><h3>Send material to vendor</h3>
        <div><label>How is the work done?</label><select id="jw-pat">
          <option value="STANDARD_OUT_RETURN">Send out → Vendor works → Return to factory</option>
          <option value="VENDOR_TO_VENDOR">Direct from Vendor A → Vendor B</option>
          <option value="OVERFLOW_SPLIT">Part in-house, part outside</option>
          <option value="VENDOR_SUPPLIED_MATL">Vendor uses their own material too</option>
          <option value="SCRAP_RETAINED_OR_SOLD">Scrap kept or sold to vendor</option>
        </select></div>
        <div><label>Vendor</label><select id="jw-ven">${jws.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
        <div class="g c2"><div><label>Quantity</label><input id="jw-qty" type="number" value="40"/></div><div><label>What happens to scrap?</label><select id="jw-scr-mode">
          <option value="RETURN_TO_FACTORY">Return scrap to factory</option>
          <option value="KEEP_FREE">Vendor keeps scrap free</option>
          <option value="DEDUCT_OR_SELL">Deduct scrap from vendor bill</option>
        </select></div></div>
        <button class="btn p" id="jw-out">Scan QR &amp; print challan</button>
      </div>
      <div class="pn g"><h3>Receive material back</h3>
        <div><label>Printed challan QR code</label><input id="jw-ret-qr" value="${esc(state.lastChallan?.challan?.challanQrCode || '')}" placeholder="Scan or paste challan QR"/></div>
        <div class="g c2"><div><label>Vendor work charge (₹)</label><input id="jw-chg" type="number" value="1200"/></div><div><label>Scrap amount deducted (₹)</label><input id="jw-scr" type="number" value="200"/></div></div>
        <button class="btn p" id="jw-in">Receive back &amp; save bill</button>
        <p class="sm mu">Automatically adds job charges to stock cost and deducts TDS if applicable.</p>
      </div>
    </div>
    <div class="pn"><h3>Outside work challans (GST ITC-04 tracked)</h3><div id="jw-table"></div></div>`;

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
