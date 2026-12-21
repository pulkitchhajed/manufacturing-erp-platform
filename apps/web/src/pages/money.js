import { state, api, reloadBootstrap } from '../api.js';
import { esc, fmtInr, renderDataTable, toast } from '../components/ui.js';

export async function renderMoney(pane) {
  const s = state.data.statements;
  const out = await api('/api/outstanding');
  const cons = await api('/api/consolidation/eliminated?elim=0');

  pane.innerHTML = `
    <div class="hd"><div><h1>Money</h1><p class="mu">See who owes you, who you owe, party statements, profit &amp; loss, and manual entries.</p></div></div>
    <div class="g c2">
      <div class="pn"><h3>Profit &amp; Loss summary</h3>
        <table><tbody>
          <tr><td>Total sales</td><td class="r">${fmtInr(s.profitAndLoss.sales)}</td></tr>
          <tr><td>Cost of goods sold</td><td class="r">${fmtInr(s.profitAndLoss.cogs)}</td></tr>
          <tr><td><b>Gross profit</b></td><td class="r"><b>${fmtInr(s.profitAndLoss.grossProfit)}</b></td></tr>
          <tr><td>Extra material loss</td><td class="r">${fmtInr(s.profitAndLoss.abnormalLoss)}</td></tr>
          <tr><td><b>Net profit (before expenses)</b></td><td class="r"><b>${fmtInr(s.profitAndLoss.netProfitBeforeOpex)}</b></td></tr>
        </tbody></table>
      </div>
      <div class="pn g"><h3>Record a payment or expense</h3>
        <div class="g c2"><div><label>Entry type</label><select id="v-type"><option value="JOURNAL">Journal entry</option><option value="PAYMENT">Payment made</option><option value="RECEIPT">Money received</option><option value="CONTRA">Bank transfer</option></select></div><div><label>Amount (₹)</label><input id="v-amt" type="number" value="25000"/></div></div>
        <div class="g c2"><div><label>From / Expense account</label><input id="v-dr" value="RENT_EXPENSE"/></div><div><label>Paid via / Credit account</label><input id="v-cr" value="BANK_MAIN"/></div></div>
        <div><label>Note</label><input id="v-nar" value="December factory rent"/></div>
        <button class="btn p" id="v-btn">Save balanced entry</button>
      </div>
    </div>
    <div class="g c2">
      <div class="pn"><h3>Money to receive (${fmtInr(out.totalReceivable)})</h3><div id="ar-tbl"></div></div>
      <div class="pn"><h3>Bills to pay (${fmtInr(out.totalPayable)})</h3><div id="ap-tbl"></div></div>
    </div>
    <div class="pn"><h3>All-companies combined sales</h3>
      <p class="sm mu">Total sales: <b>${fmtInr(cons.grossSales)}</b> · Internal transfers removed: <b>${fmtInr(cons.eliminatedInterCompanyInr)}</b> · Net sales: <b>${fmtInr(cons.consolidatedNetSales)}</b></p>
    </div>
    <div class="pn g"><h3>Party statement (running balance)</h3>
      <div class="row">
        <select id="lg-party" style="max-width:300px">${state.data.parties.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.partyType)})</option>`).join('')}</select>
        <button class="btn p" id="lg-go">View statement</button>
      </div>
      <div id="lg-out"></div>
    </div>
    <div class="pn"><h3>Books balance check (${fmtInr(s.checks.totalDr)} = ${fmtInr(s.checks.totalCr)})</h3><div id="tb-tbl"></div></div>`;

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
