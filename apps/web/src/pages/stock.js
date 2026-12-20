import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';
import { openQrScanModal } from '../components/qr-modal.js';

export function renderStock(pane) {
  const balances = state.data.stockBalances || [];
  const locs = state.data.locations || [];
  const items = state.data.items || [];

  pane.innerHTML = `
    <div class="hd">
      <div><h1>Stock, Bin Transfers &amp; Batch Genealogy</h1><p class="mu">QR-verified transfers · Backward/forward batch traceability · Remnant split labels</p></div>
      <div class="row">
        <a class="btn" target="_blank" href="/api/labels/a4-grid?cols=3">A4 QR Grid</a>
        <button class="btn" id="st-count">Blind Stock Count (QR)</button>
        <button class="btn p" id="st-xfer">Transfer Stock (QR Gate)</button>
      </div>
    </div>
    <div class="g c2">
      <div class="pn g"><h3>Batch Traceability Search</h3>
        <div class="row"><input id="tr-code" value="B-2611-04" placeholder="Enter batch code"/><button class="btn p" id="tr-go">Trace</button></div>
        <div id="tr-out"></div>
      </div>
      <div class="pn g"><h3>Transfer Destination</h3>
        <div><label>Item</label><select id="tr-item">${items.map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select></div>
        <div><label>To Bin</label><select id="tr-to">${locs.map((l) => `<option value="${l.id}">${esc(l.name)} (${esc(l.stageBucket)})</option>`).join('')}</select></div>
      </div>
    </div>
    <div class="pn"><h3>Stock Balances &amp; Active QR Labels</h3><div id="st-table"></div></div>`;

  pane.querySelector('#st-count').onclick = () => {
    openQrScanModal({
      title: 'Blind Physical Stock Count (QR + Typed Qty)',
      defaultQr: state.lastGrn?.label?.qrPayload || '',
      defaultQty: '',
      onConfirm: async (proof) => {
        const res = await api('/api/stock/count', {
          method: 'POST',
          body: { itemId: pane.querySelector('#tr-item').value, batchCode: pane.querySelector('#tr-code').value, ...proof },
        });
        toast(`Counted ${res.countedQty} vs System ${res.systemQty} (Variance: ${res.varianceQty})`);
        await reloadBootstrap(); renderStock(pane);
      },
    });
  };
  pane.querySelector('#st-xfer').onclick = () => {
    openQrScanModal({
      title: 'Stock Transfer (Scan QR + Typed Qty)',
      defaultQr: state.lastGrn?.label?.qrPayload || '',
      defaultQty: 10,
      onConfirm: async (proof) => {
        await api('/api/stock/transfer', {
          method: 'POST',
          body: { itemId: pane.querySelector('#tr-item').value, batchCode: pane.querySelector('#tr-code').value, toLocationId: pane.querySelector('#tr-to').value, qty: proof.typedQty, ...proof },
        });
        toast('Stock transferred & verified!'); await reloadBootstrap(); renderStock(pane);
      },
    });
  };
  pane.querySelector('#tr-go').onclick = async () => {
    const code = pane.querySelector('#tr-code').value.trim();
    const res = await api(`/api/trace/${encodeURIComponent(code)}`);
    pane.querySelector('#tr-out').innerHTML = `<pre class="code">${esc(JSON.stringify(res, null, 2))}</pre>`;
  };

  renderDataTable('st-table', {
    rows: balances.map((b) => ({
      item: items.find((i) => i.id === b.itemId)?.name || b.itemId,
      location: locs.find((l) => l.id === b.locationId)?.name || b.locationId,
      batchCode: b.batchCode, onHandQty: b.onHandQty, avgUnitCost: b.avgUnitCost.toFixed(2),
    })),
    emptyText: 'No stock balances yet. Create a GRN in Buying.',
    columns: [
      { key: 'item', label: 'Item' }, { key: 'location', label: 'Location' },
      { key: 'batchCode', label: 'Batch' }, { key: 'onHandQty', label: 'On Hand', align: 'r' },
      { key: 'avgUnitCost', label: 'Avg Cost', align: 'r' },
    ],
  });
}
