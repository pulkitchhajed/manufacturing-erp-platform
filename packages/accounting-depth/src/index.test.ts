import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAnnualDepreciation,
  computeBudgetVariance,
  parseBankStatementCsv,
  reconcileBankStatement,
  dryRunImportCsvOrTally,
  consolidateWithEliminations,
  renderConfigurableInvoiceHtml,
  renderA4LabelGridHtml,
} from './index.ts';

test('Fixed assets applies Schedule II SLM & IT Act <180 days half-year rule', () => {
  const halfYear = calculateAnnualDepreciation({
    costInr: 100000, salvageValueInr: 10000, usefulLifeYears: 9, method: 'SLM',
    accumulatedDepInr: 0, acquisitionDateIso: '2026-11-15', fyEndDateIso: '2027-03-31',
    itBlockRatePct: 15, itOpeningWdvInr: 100000,
  });
  assert.equal(halfYear.schedule2BookDepInr, 10000);
  assert.equal(halfYear.itHalfYearRuleApplied, true);
  assert.equal(halfYear.itActDepInr, 7500); // 15% / 2 = 7.5%

  const fullYear = calculateAnnualDepreciation({
    costInr: 100000, salvageValueInr: 10000, usefulLifeYears: 9, method: 'SLM',
    accumulatedDepInr: 0, acquisitionDateIso: '2026-04-01', fyEndDateIso: '2027-03-31',
    itBlockRatePct: 15, itOpeningWdvInr: 100000,
  });
  assert.equal(fullYear.itHalfYearRuleApplied, false);
  assert.equal(fullYear.itActDepInr, 15000);
});

test('Budget vs Actual flags over-budget cost centre', () => {
  const res = computeBudgetVariance(
    [{ costCentre: 'PLANT1', account: 'POWER', periodYm: '2026-12', budgetInr: 50000 }],
    [{ costCentre: 'PLANT1', account: 'POWER', periodYm: '2026-12', actualInr: 58000 }],
  );
  assert.equal(res[0]!.overBudget, true);
  assert.equal(res[0]!.varianceInr, -8000);
  assert.equal(res[0]!.utilizationPct, 116);
});

test('Bank CSV reconciliation matches UTR/ref & exact amount+date and isolates unmatched rows', () => {
  const csv = `date,ref,desc,amount\n2026-12-10,UTR111,Gupta Payment,17700\n2026-12-12,UTR999,Bank Charge,-150`;
  const bankRows = parseBankStatementCsv(csv);
  const res = reconcileBankStatement(bankRows, [{ id: 'je1', date: '2026-12-10', reference: 'UTR111', amount: 17700 }]);
  assert.equal(res.matched.length, 1);
  assert.equal(res.unmatchedBank.length, 1);
  assert.equal(res.unmatchedBank[0]!.amount, -150);
});

test('Tally XML and Item CSV dry-run reject invalid GSTIN, duplicate SKUs, and unknown UoM', () => {
  const tally = `<ENVELOPE><LEDGER NAME="Good Co"><PARTYGSTIN>23ABCDE1234F1Z5</PARTYGSTIN></LEDGER><LEDGER NAME="Bad Co"><PARTYGSTIN>BADGST</PARTYGSTIN></LEDGER></ENVELOPE>`;
  const tRes = dryRunImportCsvOrTally(tally, new Set(['kg']), new Set());
  assert.equal(tRes.validRows.length, 1);
  assert.equal(tRes.errorRows.length, 1);
  assert.equal(tRes.canCommit, false);

  const csv = `sku,name,uom,rate\nRM-NEW,Copper Wire,kg,850\nRM-DUP,Old Steel,kg,100\nRM-BAD,Mystery,zzz,50`;
  const cRes = dryRunImportCsvOrTally(csv, new Set(['kg']), new Set(['RM-DUP']));
  assert.equal(cRes.validRows.length, 1);
  assert.equal(cRes.errorRows.length, 2);
});

test('Inter-company consolidation eliminates internal transfers cleanly', () => {
  const cons = consolidateWithEliminations(
    [
      { companyCode: 'STEELBOX', sales: 150000, purchases: 80000, cogs: 100000 },
      { companyCode: 'SHARMAFAB', sales: 50000, purchases: 20000, cogs: 30000 },
    ],
    50000,
  );
  assert.equal(cons.grossSales, 200000);
  assert.equal(cons.consolidatedNetSales, 150000);
  assert.equal(cons.consolidatedNetCogs, 80000);
  assert.equal(cons.consolidatedGrossProfit, 70000);
});

test('Configurable PDF template & A4 QR grid render cleanly', () => {
  const html = renderConfigurableInvoiceHtml(
    { layout: 'LOGO_TOP', accentColor: '#2f6f4f', showBankDetails: true, showEwayBill: true, showTerms: true, termsText: 'Due 30d' },
    { companyName: 'Steelbox', gstin: '23ABCDE1234F1Z5', address: 'Indore', bankDetails: 'HDFC', docNumber: 'INV/26-27/0001', docDate: '2026-12-20', partyName: 'Gupta', taxable: 15000, gst: 2700, total: 17700, irn: 'ABC12345678901234', ewayBillNo: 'EWB-9988' },
  );
  assert.match(html, /EWB-9988/);
  assert.match(html, /Due 30d/);

  const grid = renderA4LabelGridHtml([{ labelCode: 'LB-01', itemName: 'Steel', batchCode: 'B1', qtyText: '98 kg', qrPayload: 'ERP1:LB-01:ABCDEF12' }], 3);
  assert.match(grid, /grid-template-columns:repeat\(3,1fr\)/);
});
