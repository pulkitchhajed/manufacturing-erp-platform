import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, renderDataTable, toast } from '../components/ui.js';

export async function renderMoney(pane) {
  const s = state.data.statements;
  const out = await api('/api/outstanding');
  const cons = await api('/api/consolidation/eliminated?elim=0');

  pane.innerHTML = `
    <div class="hd"><div><h1>Money, Ledgers, Ageing &amp; Consolidation</h1><p class="mu">Dynamic MSME Sec 43B(h) ageing · Balanced manual vouchers · Multi-entity consolidation</p></div></div>
    <div class="g c2">
      <div class="pn"><h3>Profit &amp; Loss</h3>
        <table><tbody>
          <tr><td>Sales</td><td class="r">${fmtInr(s.profitAndLoss.sales)}</td></tr>
          <tr><td>COGS</td><td class="r">${fmtInr(s.profitAndLoss.cogs)}</td></tr>
          <tr><td><b>Gross Profit</b></td><td class="r"><b>${fmtInr(s.profitAndLoss.grossProfit)}</b></td></tr>
          <tr><td>Abnormal Loss</td><td class="r">${fmtInr(s.profitAndLoss.abnormalLoss)}</td></tr>
          <tr><td><b>Net Profit (pre-OpEx)</b></td><td class="r"><b>${fmtInr(s.profitAndLoss.netProfitBeforeOpex)}</b></td></tr>
        </tbody></table>
      </div>
      <div class="pn g"><h3>Manual Voucher (Balanced Dr = Cr)</h3>
        <div class="g c2"><div><label>Type</label><select id="v-type"><option>JOURNAL</option><option>PAYMENT</option><option>RECEIPT</option><option>CONTRA</option></select></div><div><label>Amount (₹)</label><input id="v-amt" type="number" value="25000"/></div></div>
        <div class="g c2"><div><label>Debit Account</label><input id="v-dr" value="RENT_EXPENSE"/></div><div><label>Credit Account</label><input id="v-cr" value="BANK_MAIN"/></div></div>
        <div><label>Narration</label><input id="v-nar" value="December factory rent"/></div>
        <button class="btn p" id="v-btn">Post Balanced Voucher</button>
      </div>
    </div>
    <div class="g c2">
      <div class="pn"><h3>Receivables (${fmtInr(out.totalReceivable)})</h3><div id="ar-tbl"></div></div>
      <div class="pn"><h3>Payables &amp; MSME 43B(h) (${fmtInr(out.totalPayable)})</h3><div id="ap-tbl"></div></div>
    </div>
    <div class="pn"><h3>Multi-Entity Consolidation</h3>
      <p class="sm mu">Gross Sales: <b>${fmtInr(cons.grossSales)}</b> · Eliminated: <b>${fmtInr(cons.eliminatedInterCompanyInr)}</b> · Net Sales: <b>${fmtInr(cons.consolidatedNetSales)}</b></p>
    </div>
    <div class="pn g"><h3>Party Ledger (Running Balance)</h3>
      <div class="row">
        <select id="lg-party" style="max-width:300px">${state.data.parties.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.partyType)})</option>`).join('')}</select>
        <button class="btn p" id="lg-go">Load Ledger</button>
      </div>
      <div id="lg-out"></div>
    </div>
    <div class="pn"><h3>Trial Balance (Dr ${fmtInr(s.checks.totalDr)} = Cr ${fmtInr(s.checks.totalCr)})</h3><div id="tb-tbl"></div></div>`;

  pane.querySelector('#lg-go').onclick = async () => {
    const pid = pane.querySelector('#lg-party').value;
    const led = await api(`/api/ledger/party/${encodeURIComponent(pid)}`);
    renderDataTable('lg-out', {
      rows: led.rows, emptyText: 'No ledger entries for this party yet.',
      columns: [
        { key: 'date', label: 'Date' }, { key: 'entryNumber', label: 'Voucher' }, { key: 'narration', label: 'Narration' },
        { key: 'debit', label: 'Debit', align: 'r', render: (r) => r.debit ? fmtInr(r.debit) : '' },
        { key: 'credit', label: 'Credit', align: 'r', render: (r) => r.credit ? fmtInr(r.credit) : '' },
        { key: 'balance', label: 'Running Bal', align: 'r', render: (r) => fmtInr(r.balance) },
      ],
    });
  };
  pane.querySelector('#v-btn').onclick = async () => {
    try {
      const amt = +pane.querySelector('#v-amt').value;
      await api('/api/vouchers', {
        method: 'POST',
        body: {
          voucherType: pane.querySelector('#v-type').value, narration: pane.querySelector('#v-nar').value,
          lines: [{ account: pane.querySelector('#v-dr').value, debit: amt, credit: 0 }, { account: pane.querySelector('#v-cr').value, debit: 0, credit: amt }],
        },
      });
      toast('Voucher posted!'); await reloadBootstrap(); renderMoney(pane);
    } catch (e) { toast(e.message, true); }
  };

  renderDataTable('ar-tbl', {
    rows: out.receivables, emptyText: 'No open receivables.',
    columns: [
      { key: 'docNumber', label: 'Invoice' }, { key: 'partyName', label: 'Customer' },
      { key: 'outstanding', label: 'Due', align: 'r', render: (r) => fmtInr(r.outstanding) },
      { key: 'docId', label: 'Action', render: (r) => `<button class="btn sm p" data-pay="${r.docId}" data-amt="${r.outstanding}">Receive</button>` },
    ],
  });
  renderDataTable('ap-tbl', {
    rows: out.payables, emptyText: 'No open payables.',
    columns: [
      { key: 'docNumber', label: 'Bill' },
      { key: 'partyName', label: 'Supplier', render: (r) => `${esc(r.partyName)} ${r.msmeWarning ? '<span class="tg wn">MSME</span>' : ''}` },
      { key: 'dueDate', label: 'Due Date' },
      { key: 'outstanding', label: 'Amount', align: 'r', render: (r) => fmtInr(r.outstanding) },
      { key: 'docId', label: 'Action', render: (r) => `<button class="btn sm p" data-pay="${r.docId}" data-amt="${r.outstanding}">Pay</button>` },
    ],
  });
  pane.querySelectorAll('[data-pay]').forEach((b) => {
    b.onclick = async () => {
      await api('/api/payments', { method: 'POST', body: { docId: b.dataset.pay, amount: +b.dataset.amt, mode: 'NEFT', reference: 'UTR' + Date.now().toString().slice(-6) } });
      toast('Payment allocated & ledger updated!'); await reloadBootstrap(); renderMoney(pane);
    };
  });
  renderDataTable('tb-tbl', {
    rows: s.trialBalance, emptyText: 'No journal entries yet.',
    columns: [
      { key: 'account', label: 'Account' },
      { key: 'debit', label: 'Debit', align: 'r', render: (r) => r.debit ? fmtInr(r.debit) : '' },
      { key: 'credit', label: 'Credit', align: 'r', render: (r) => r.credit ? fmtInr(r.credit) : '' },
    ],
  });
}
