import { state, api, reloadBootstrap } from '../api.js';
import { esc, renderDataTable, toast } from '../components/ui.js';

export async function renderReports(pane) {
  const tpl = await api('/api/templates/pdf');
  pane.innerHTML = `
    <div class="hd">
      <div><h1>Bills, reports &amp; import</h1><p class="mu">Change how your bills look, download CSV reports, or bring items from Tally or Excel.</p></div>
      <a class="btn" target="_blank" href="/api/labels/a4-grid?cols=3">Printable A4 QR Grid</a>
    </div>
    <div class="g c2">
      <div class="pn g"><h3>Invoice look &amp; layout</h3>
        <div><label>Style</label><select id="tp-lay"><option ${tpl.layout==='LOGO_TOP'?'selected':''}>LOGO_TOP</option><option ${tpl.layout==='PLAIN'?'selected':''}>PLAIN</option><option ${tpl.layout==='COMPACT'?'selected':''}>COMPACT</option></select></div>
        <div><label>Brand color</label><input id="tp-col" value="${esc(tpl.accentColor)}"/></div>
        <div><label>Footer terms</label><input id="tp-terms" value="${esc(tpl.termsText)}"/></div>
        <button class="btn p" id="tp-save">Save layout</button>
      </div>
      <div class="pn g"><h3>Import items from Excel / Tally</h3>
        <textarea id="imp-raw" rows="4">sku,name,uom,rate\nRM-CU-01,Copper Strip,kg,850\nRM-BR-01,Brass Rod,kg,620</textarea>
        <div class="row"><button class="btn" id="imp-dry">1. Check for mistakes</button><button class="btn p" id="imp-go">2. Import now</button></div>
        <div id="imp-out"></div>
      </div>
    </div>
    <div class="pn g"><h3>Saved reports &amp; downloads</h3>
      <p class="sm mu">Any flow field marked <b>Include in reports</b> is added automatically to the CSV download.</p>
      <div class="row"><input id="rp-name" placeholder="Report name"/><input id="rp-fields" placeholder="Fields to protect (e.g., machine_name, wastage_qty)"/><button class="btn p" id="rp-save">Save report</button><button class="btn" id="rp-run">Download CSV</button></div>
      <div id="rp-csv-out"></div>
      <div id="rp-tbl"></div>
    </div>`;

  pane.querySelector('#tp-save').onclick = async () => {
    await api('/api/templates/pdf', { method: 'POST', body: { layout: pane.querySelector('#tp-lay').value, accentColor: pane.querySelector('#tp-col').value, showBankDetails: true, showEwayBill: true, showTerms: true, termsText: pane.querySelector('#tp-terms').value } });
    toast('PDF template updated!');
  };
  pane.querySelector('#imp-dry').onclick = async () => {
    const r = await api('/api/import/dry-run', { method: 'POST', body: { payload: pane.querySelector('#imp-raw').value } });
    pane.querySelector('#imp-out').innerHTML = `<pre class="code">${esc(JSON.stringify(r, null, 2))}</pre>`;
  };
  pane.querySelector('#imp-go').onclick = async () => {
    try {
      const r = await api('/api/import/commit', { method: 'POST', body: { payload: pane.querySelector('#imp-raw').value } });
      toast(`Imported ${r.committedCount} record(s)!`); await reloadBootstrap();
    } catch (e) { toast(e.message, true); }
  };
  pane.querySelector('#rp-run').onclick = async () => {
    const r = await api('/api/reports/run');
    const blob = new Blob([r.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const extra = (r.reportableFlowFields || []).length ? ` (includes flow field(s): ${r.reportableFlowFields.map(esc).join(', ')})` : '';
    pane.querySelector('#rp-csv-out').innerHTML = `<div class="between sm"><span>${r.rowCount} row(s) generated${extra}.</span><a class="btn sm p" href="${url}" download="erp-report.csv">Download CSV</a></div>`;
  };
  pane.querySelector('#rp-save').onclick = async () => {
    const req = pane.querySelector('#rp-fields').value.split(',').map((s) => s.trim()).filter(Boolean);
    await api('/api/reports', { method: 'POST', body: { reportName: pane.querySelector('#rp-name').value || 'Custom Report', docType: 'PRODUCTION_ROUTING', requiredFields: req } });
    toast('Saved report & linked dependency guard to Flow Designer!'); await reloadBootstrap(); renderReports(pane);
  };

  renderDataTable('rp-tbl', {
    rows: state.data.savedReports, emptyText: 'No saved reports.',
    columns: [
      { key: 'reportName', label: 'Report' }, { key: 'docType', label: 'Flow' },
      { key: 'requiredFields', label: 'Locked Required Fields', render: (r) => (r.requiredFields || []).map((f) => `<span class="tg wn">${esc(f)}</span>`).join(' ') },
    ],
  });
}
