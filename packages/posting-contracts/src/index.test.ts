import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGrnReceiptJournal,
  buildQcDecisionJournal,
  buildPurchaseBillJournal,
  computeLandedUnitCost,
  computeAbnormalLoss,
  buildJobWorkReturnJournal,
  assertInvoiceMutable,
  computeMsmeDueDate,
} from './index.ts';

test('GRN -> QC_HOLD -> Partial QC -> 3-way matched bill follows PRD v4.0 exact math', () => {
  const grn = buildGrnReceiptJournal(98, 100);
  assert.equal(grn[0]!.debit, 9800);
  assert.equal(grn[1]!.credit, 9800);

  const qc = buildQcDecisionJournal(96, 2, 100);
  assert.equal(qc.find((l) => l.account === 'INV_RAW_STORE')!.debit, 9600);
  assert.equal(qc.find((l) => l.account === 'INV_REJECTED')!.debit, 200);

  // Over-billing 100 kg on 98 kg received is BLOCKED without Debit Note
  assert.throws(
    () => buildPurchaseBillJournal({ receivedQty: 98, billedQty: 100, unitRate: 100, gstRatePct: 18 }),
    /OVERBILL_BLOCKED_GST_16_2_B/,
  );

  // Matched 98 kg bill succeeds cleanly with TDS at credit
  const bill = buildPurchaseBillJournal({ receivedQty: 98, billedQty: 98, unitRate: 100, gstRatePct: 18, tdsRatePct: 0.1 });
  assert.equal(bill.tdsAmount, 9.8);
  assert.equal(bill.netPayable, 11554.2);
});

test('Landed cost over 98 kg received = ₹105.10/kg + GTA RCM 5%', () => {
  const landed = computeLandedUnitCost({ receivedQty: 98, goodsRate: 100, freightBill: 500, gtaRcm5Pct: true });
  assert.equal(landed.displayUnitCost, 105.1);
  assert.equal(landed.rcmGst, 25);
});

test('Reconciled Steel Storage Box abnormal loss = 0.40 kg * ₹105.10 = ₹42.04', () => {
  const loss = computeAbnormalLoss({ stdMaterialQty: 80, allowedNormalLossPct: 2, actualUsedQty: 82, unitCost: 105.1 });
  assert.equal(loss.allowedNormalLossQty, 1.6);
  assert.equal(loss.abnormalLossQty, 0.4);
  assert.equal(loss.abnormalLossInr, 42.04);
});

test('Job work return capitalizes processing charge net of scrap & deducts TDS 194C', () => {
  const lines = buildJobWorkReturnJournal({
    materialValue: 10000,
    processingCharge: 1200,
    scrapDeductedByVendor: 200,
    gstOnServicePct: 12,
    tds194cPct: 2,
  });
  assert.equal(lines.find((l) => l.account === 'INV_QC_HOLD')!.debit, 11000);
  assert.equal(lines.find((l) => l.account === 'AP_JOB_WORKER')!.credit, 1100); // 1000 + 120 - 20
});

test('IRN 24h lock and MSME Sec 43B(h) 15/45 day limits work correctly', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  assert.doesNotThrow(() => assertInvoiceMutable(new Date('2026-12-20T00:00:00Z'), now));
  assert.throws(() => assertInvoiceMutable(new Date('2026-12-18T00:00:00Z'), now), /IRN_LOCKED_24H/);

  assert.equal(computeMsmeDueDate('2026-11-01', 'SMALL', false, 60).dueDateIso, '2026-11-16'); // capped at 15d
  assert.equal(computeMsmeDueDate('2026-11-01', 'SMALL', true, 60).dueDateIso, '2026-12-16'); // capped at 45d
  assert.equal(computeMsmeDueDate('2026-11-01', 'MEDIUM', false, 60).msmeApplicable, false); // Medium excluded
});
