import { state, api, reloadBootstrap } from '../api.js';
import { esc, openModal, closeModal, renderDataTable, toast } from '../components/ui.js';

let sub = 'items';

export function renderMasters(pane) {
  pane.innerHTML = `
    <div class="hd">
      <div><h1>Items &amp; contacts</h1><p class="mu">Add everything you buy, make, or sell — plus suppliers, customers, and outside vendors.</p></div>
      <div class="row">
        <button class="btn p" id="m-add-item">+ Item</button>
        <button class="btn p" id="m-add-party">+ Contact</button>
        <button class="btn" id="m-add-uom">+ Unit</button>
        <button class="btn" id="m-add-bin">+ Store / Bin</button>
      </div>
    </div>
    <div class="tabs">
      ${[{ k: 'items', l: 'Items' }, { k: 'parties', l: 'Contacts' }, { k: 'uoms', l: 'Units' }, { k: 'bins', l: 'Stores & Bins' }].map((t) => `<button class="${sub === t.k ? 'on' : ''}" data-sub="${t.k}">${t.l}</button>`).join('')}
    </div>
    <div class="pn" id="m-table"></div>`;

  pane.querySelectorAll('[data-sub]').forEach((b) => { b.onclick = () => { sub = b.dataset.sub; renderMasters(pane); }; });

  if (sub === 'items') {
    renderDataTable('m-table', {
      rows: state.data.items,
      searchPlaceholder: 'Search SKU, name, HSN…',
      columns: [
        { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Name' }, { key: 'itemType', label: 'Type' },
        { key: 'hsnSacCode', label: 'HSN/SAC' },
        { key: 'primaryUom', label: 'UoM / Dual', render: (r) => `${esc(r.primaryUom)}${r.dualUomEnabled ? ` / <b>${esc(r.secondaryUom)}</b>` : ''}` },
        { key: 'costingMethod', label: 'Costing' },
      ],
    });
  } else if (sub === 'parties') {
    renderDataTable('m-table', {
      rows: state.data.parties,
      searchPlaceholder: 'Search name, GSTIN, type…',
      columns: [
        { key: 'name', label: 'Name' }, { key: 'partyType', label: 'Type' }, { key: 'gstin', label: 'GSTIN' },
        { key: 'msmeCategory', label: 'MSME 43B(h)', render: (r) => r.msmeCategory !== 'NONE' ? `<span class="tg wn">${esc(r.msmeCategory)} (${r.msmeWrittenAgreement ? '45d' : '15d'})</span>` : '—' },
        { key: 'paymentTermsDays', label: 'Terms', render: (r) => `${r.paymentTermsDays}d` },
        { key: 'id', label: 'Actions', render: (r) => `<button class="btn sm d" data-dpdp="${r.id}">DPDP Anonymize</button>` },
      ],
    });
    pane.querySelectorAll('[data-dpdp]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Anonymize personal data (PII)? Statutory GST/accounting vouchers stay retained for 8 years.')) return;
        await api('/api/dpdp/anonymize', { method: 'POST', body: { partyId: b.dataset.dpdp } });
        toast('PII anonymized; 8-year vouchers retained.');
        await reloadBootstrap(); renderMasters(pane);
      };
    });
  } else if (sub === 'uoms') {
    renderDataTable('m-table', {
      rows: state.data.uoms,
      searchPlaceholder: 'Search unit code or category…',
      columns: [{ key: 'code', label: 'Code' }, { key: 'label', label: 'Label' }, { key: 'category', label: 'Category' }, { key: 'baseFactor', label: 'Base Factor' }],
    });
  } else {
    renderDataTable('m-table', {
      rows: state.data.locations || [],
      searchPlaceholder: 'Search bin code or stage…',
      columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'stageBucket', label: 'Stage' }, { key: 'binQrCode', label: 'Bin QR', render: (r) => `<code>${esc(r.binQrCode)}</code>` }],
    });
  }

  pane.querySelector('#m-add-item').onclick = () => openModal('Create Item', `
    <div class="g c2"><div><label>SKU</label><input id="i-sku"/></div><div><label>Name</label><input id="i-name"/></div></div>
    <div class="g c2"><div><label>Type</label><select id="i-type"><option>RAW_MATERIAL</option><option>FINISHED</option><option>SEMI_FINISHED</option><option>PACKING</option><option>CONSUMABLE</option><option>SCRAP</option><option>TRADING</option></select></div>
    <div><label>HSN/SAC</label><input id="i-hsn" value="7209"/></div></div>
    <div class="g c2"><div><label>Primary UoM</label><select id="i-uom">${state.data.uoms.map((u) => `<option>${esc(u.code)}</option>`).join('')}</select></div>
    <div><label>Costing Method</label><select id="i-cost"><option>WEIGHTED_AVG</option><option>FIFO</option><option>SPECIFIC_BATCH</option><option>STANDARD</option><option>JOB_PROCESS</option></select></div></div>
    <label><input type="checkbox" id="i-dual"/> Enable Dual-UoM</label>
    <div><label>Secondary UoM (if dual)</label><input id="i-sec" placeholder="sheet"/></div>
    <button class="btn p" id="i-save">Save Item</button>`, (m) => {
    m.querySelector('#i-save').onclick = async () => {
      try {
        await api('/api/items', { method: 'POST', body: {
          sku: m.querySelector('#i-sku').value, name: m.querySelector('#i-name').value, itemType: m.querySelector('#i-type').value,
          hsnSacCode: m.querySelector('#i-hsn').value, gstRatePct: 18, primaryUom: m.querySelector('#i-uom').value,
          costingMethod: m.querySelector('#i-cost').value, dualUomEnabled: m.querySelector('#i-dual').checked, secondaryUom: m.querySelector('#i-sec').value || undefined,
        }});
        toast('Item created!'); closeModal(); await reloadBootstrap(); renderMasters(pane);
      } catch (e) { toast(e.message, true); }
    };
  });

  pane.querySelector('#m-add-party').onclick = () => openModal('Create Party (MSME 43B(h) Ready)', `
    <div class="g c2"><div><label>Name</label><input id="p-name"/></div><div><label>Type</label><select id="p-type"><option>SUPPLIER</option><option>CUSTOMER</option><option>JOB_WORKER</option><option>TRANSPORTER</option><option>BOTH</option></select></div></div>
    <div class="g c2"><div><label>GSTIN</label><input id="p-gst"/></div><div><label>Phone</label><input id="p-ph"/></div></div>
    <div class="g c2"><div><label>MSME Category</label><select id="p-msme"><option>NONE</option><option>MICRO</option><option>SMALL</option><option>MEDIUM</option></select></div><div><label>Payment Terms (days)</label><input id="p-terms" type="number" value="30"/></div></div>
    <label><input type="checkbox" id="p-agmt"/> Written MSME payment agreement (45d cap vs 15d)</label>
    <button class="btn p" id="p-save">Save Party</button>`, (m) => {
    m.querySelector('#p-save').onclick = async () => {
      try {
        await api('/api/parties', { method: 'POST', body: {
          name: m.querySelector('#p-name').value, partyType: m.querySelector('#p-type').value,
          gstin: m.querySelector('#p-gst').value, phone: m.querySelector('#p-ph').value,
          msmeCategory: m.querySelector('#p-msme').value, paymentTermsDays: +m.querySelector('#p-terms').value,
          msmeWrittenAgreement: m.querySelector('#p-agmt').checked,
        }});
        toast('Party created!'); closeModal(); await reloadBootstrap(); renderMasters(pane);
      } catch (e) { toast(e.message, true); }
    };
  });

  pane.querySelector('#m-add-uom').onclick = () => openModal('Add Custom UoM', `
    <div class="g c2"><div><label>Code</label><input id="u-code" placeholder="reel"/></div><div><label>Label</label><input id="u-label" placeholder="Reel"/></div></div>
    <div><label>Category</label><select id="u-cat"><option>PACKAGING</option><option>WEIGHT</option><option>LENGTH</option><option>AREA</option><option>VOLUME</option><option>COUNT</option><option>TIME</option></select></div>
    <button class="btn p" id="u-save">Save UoM</button>`, (m) => {
    m.querySelector('#u-save').onclick = async () => {
      try {
        await api('/api/uoms', { method: 'POST', body: { code: m.querySelector('#u-code').value, label: m.querySelector('#u-label').value, category: m.querySelector('#u-cat').value } });
        toast('Custom UoM added!'); closeModal(); await reloadBootstrap(); renderMasters(pane);
      } catch (e) { toast(e.message, true); }
    };
  });

  pane.querySelector('#m-add-bin').onclick = () => openModal('Create Storage Bin (with QR)', `
    <div class="g c2"><div><label>Code</label><input id="b-code" placeholder="RACK-A1"/></div><div><label>Name</label><input id="b-name" placeholder="Rack A1"/></div></div>
    <div><label>Stage Bucket</label><select id="b-stg"><option>RAW_STORE</option><option>FG_STORE</option><option>WIP</option><option>QC_HOLD</option><option>REJECTED</option><option>SCRAP</option></select></div>
    <button class="btn p" id="b-save">Create Bin QR</button>`, (m) => {
    m.querySelector('#b-save').onclick = async () => {
      try {
        const loc = await api('/api/locations', { method: 'POST', body: { code: m.querySelector('#b-code').value, name: m.querySelector('#b-name').value, stageBucket: m.querySelector('#b-stg').value } });
        toast(`Created ${loc.binQrCode}`); closeModal(); await reloadBootstrap(); renderMasters(pane);
      } catch (e) { toast(e.message, true); }
    };
  });
}
