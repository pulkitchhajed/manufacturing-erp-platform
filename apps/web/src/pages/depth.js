import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, toast } from '../components/ui.js';

export async function renderDepth(pane) {
  const [assets, budgets, alerts] = await Promise.all([api('/api/fixed-assets'), api('/api/budgets'), api('/api/alerts')]);
  pane.innerHTML = `
    <div class="hd"><div><h1>Assets, budgets &amp; bank</h1><p class="mu">Track machines &amp; depreciation, spending limits, and match bank statements.</p></div></div>
    <div class="g c2">
      <div class="pn g"><h3>Machines &amp; assets (${assets.length})</h3>
        <div class="g c2"><div><label>Asset name</label><input id="fa-name" value="Hydraulic Press"/></div><div><label>Purchase cost (₹)</label><input id="fa-cost" type="number" value="100000"/></div></div>
        <div class="g c2"><div><label>Bought on</label><input id="fa-date" value="2026-11-15"/></div><div><label>Tax depreciation %</label><input id="fa-it" type="number" value="15"/></div></div>
        <button class="btn p" id="fa-add">Add asset</button>
        ${assets.map((a) => `<div class="between" style="border-top:1px solid var(--line);padding-top:8px"><span>${esc(a.name)} · Used value ${fmtInr(a.accumulatedDepInr)}</span><button class="btn sm" data-dep="${a.id}">Calculate year dep.</button></div>`).join('')}
      </div>
      <div class="pn g"><h3>Monthly budgets (${budgets.length})</h3>
        <div class="g c2"><div><label>Department</label><input id="bg-cc" value="DEFAULT"/></div><div><label>Expense account</label><input id="bg-acc" value="DEPRECIATION_EXP"/></div></div>
        <div class="g c2"><div><label>Month (YYYY-MM)</label><input id="bg-ym" value="${new Date().toISOString().slice(0, 7)}"/></div><div><label>Limit (₹)</label><input id="bg-amt" type="number" value="8000"/></div></div>
        <button class="btn p" id="bg-add">Save budget</button>
        ${budgets.map((b) => `<div><div class="between sm"><span>${esc(b.costCentre)} · ${esc(b.account)}</span><span>${fmtInr(b.actualInr)} / ${fmtInr(b.budgetInr)} <span class="tg ${b.overBudget ? 'er' : 'ok'}">${b.utilizationPct}%</span></span></div><div class="bar ${b.overBudget ? 'over' : ''}"><i style="width:${Math.min(100, b.utilizationPct)}%"></i></div></div>`).join('')}
      </div>
    </div>
    <div class="g c2">
      <div class="pn g"><h3>Match bank statement (CSV)</h3>
        <textarea id="bk-csv" rows="4">date,ref,desc,amount\n2026-12-20,INV/26-27/0001,Customer Payment,17700\n2026-12-20,CHG01,Bank Fee,-150</textarea>
        <button class="btn" id="bk-go">Match bank rows</button>
        <div id="bk-out"></div>
      </div>
      <div class="pn g"><h3>Pending reminders</h3>
        <p class="sm mu">Outside work due soon: <b>${alerts.itc04Warnings.length}</b> · Waiting quality check: <b>${alerts.qcQueue.length}</b></p>
        ${alerts.itc04Warnings.map((w) => `<div class="sm"><span class="tg ${w.urgent ? 'er' : 'ok'}">${w.daysLeft}d left</span> <code>${esc(w.challanQrCode)}</code> (due ${esc(w.itc04DueDate)})</div>`).join('')}
      </div>
    </div>`;

  pane.querySelector('#fa-add').onclick = async () => {
    await api('/api/fixed-assets', { method: 'POST', body: { code: 'FA-' + Date.now().toString().slice(-4), name: pane.querySelector('#fa-name').value, acquisitionDate: pane.querySelector('#fa-date').value, costInr: +pane.querySelector('#fa-cost').value, salvageValueInr: 10000, usefulLifeYears: 9, method: 'SLM', itBlockRatePct: +pane.querySelector('#fa-it').value } });
    toast('Asset registered!'); renderDepth(pane);
  };
  pane.querySelectorAll('[data-dep]').forEach((b) => {
    b.onclick = async () => {
      const r = await api(`/api/fixed-assets/${b.dataset.dep}/depreciate`, { method: 'POST', body: { fyEndDateIso: '2027-03-31' } });
      toast(`Sched II ${fmtInr(r.calc.schedule2BookDepInr)} · IT Act ${fmtInr(r.calc.itActDepInr)}${r.calc.itHalfYearRuleApplied ? ' (50% half-year)' : ''}`);
      await reloadBootstrap(); renderDepth(pane);
    };
  });
  pane.querySelector('#bg-add').onclick = async () => {
    await api('/api/budgets', { method: 'POST', body: { costCentre: pane.querySelector('#bg-cc').value, account: pane.querySelector('#bg-acc').value, periodYm: pane.querySelector('#bg-ym').value, budgetAmountInr: +pane.querySelector('#bg-amt').value } });
    toast('Budget saved!'); renderDepth(pane);
  };
  pane.querySelector('#bk-go').onclick = async () => {
    const r = await api('/api/bank/reconcile', { method: 'POST', body: { csv: pane.querySelector('#bk-csv').value } });
    pane.querySelector('#bk-out').innerHTML = `<pre class="code">Matched: ${r.matched.length} | Unmatched Bank: ${r.unmatchedBank.length} | Unmatched Books: ${r.unmatchedBooks.length}</pre>`;
  };
}
