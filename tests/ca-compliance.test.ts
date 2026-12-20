import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGstSplit,
  computeTdsDeduction,
  consumeFifoLayers,
  computeWeightedAverage,
  computeSpecificBatchCost,
  computeStandardCostVariances,
} from '../packages/posting-contracts/src/statutory.ts';
import {
  buildGrnReceiptJournal,
  buildPurchaseBillJournal,
  computeLandedUnitCost,
  computeAbnormalLoss,
  buildJobWorkReturnJournal,
  assertInvoiceMutable,
  computeMsmeDueDate,
} from '../packages/posting-contracts/src/index.ts';
import { calculateAnnualDepreciation, consolidateWithEliminations } from '../packages/accounting-depth/src/index.ts';
import { AuditLogChain } from '../packages/platform-core/src/index.ts';
import { isValidGstin, isValidGstInvoiceNumber } from '../packages/shared-types/src/index.ts';

test('CA Checklist 1: Ind AS 2 Costing (Weighted Avg, FIFO, Specific Batch, Standard Variance, Abnormal Loss, Landed Cost)', () => {
  // Weighted Avg
  assert.equal(computeWeightedAverage(100, 100, 100, 110), 105);
  // FIFO
  const fifo = consumeFifoLayers([{ batchCode: 'B1', qty: 40, unitCost: 100 }, { batchCode: 'B2', qty: 60, unitCost: 110 }], 60);
  assert.equal(fifo.issuedValue, 6200); // 40*100 + 20*110
  assert.equal(fifo.remainingLayers[0]!.qty, 40);
  // Specific Batch
  assert.equal(computeSpecificBatchCost([{ batchCode: 'HEAT-99', qty: 50, unitCost: 120 }], 'HEAT-99', 10), 1200);
  // Standard Cost Variance
  const stdVar = computeStandardCostVariances({ stdQty: 80, actualQty: 82, stdRate: 100, actualRate: 105 });
  assert.equal(stdVar.priceVarianceInr, 410);
  assert.equal(stdVar.usageVarianceInr, 200);
  assert.equal(stdVar.totalVarianceInr, 610);
  assert.equal(stdVar.favorable, false);
  // Abnormal Loss excluded from FG
  assert.equal(computeAbnormalLoss({ stdMaterialQty: 80, allowedNormalLossPct: 2, actualUsedQty: 82, unitCost: 105.1 }).abnormalLossInr, 42.04);
  // Landed Cost + GTA RCM 5%
  assert.equal(computeLandedUnitCost({ receivedQty: 98, goodsRate: 100, freightBill: 500, gtaRcm5Pct: true }).displayUnitCost, 105.1);
});

test('CA Checklist 2: GST (Rule 46, GSTIN, CGST/SGST vs IGST, Sec 16(2)(b), 24h IRN Lock, Job Work)', () => {
  assert.equal(isValidGstin('23ABCDE1234F1Z5'), true);
  assert.equal(isValidGstInvoiceNumber('INV/26-27/0001'), true);
  assert.equal(isValidGstInvoiceNumber('INV/2026-2027/00001'), false);

  const intra = computeGstSplit({ supplierStateCode: '23', placeOfSupplyStateCode: '23', taxableAmount: 100.01, gstRatePct: 18 });
  assert.equal(intra.supplyType, 'INTRA_STATE');
  assert.equal(Math.round((intra.cgst + intra.sgst) * 100), Math.round(intra.totalTax * 100)); // zero 1-paisa leak!

  const inter = computeGstSplit({ supplierStateCode: '23', placeOfSupplyStateCode: '27', taxableAmount: 15000, gstRatePct: 18 });
  assert.equal(inter.supplyType, 'INTER_STATE');
  assert.equal(inter.igst, 2700);
  assert.equal(inter.cgst, 0);

  assert.equal(buildGrnReceiptJournal(98, 100).length, 2);
  assert.throws(() => buildPurchaseBillJournal({ receivedQty: 98, billedQty: 100, unitRate: 100, gstRatePct: 18 }), /OVERBILL_BLOCKED_GST_16_2_B/);
  assert.throws(() => assertInvoiceMutable(new Date('2026-12-18T00:00:00Z'), new Date('2026-12-20T12:00:00Z')), /IRN_LOCKED_24H/);
  assert.ok(buildJobWorkReturnJournal({ materialValue: 10000, processingCharge: 1200, gstOnServicePct: 12, tds194cPct: 2, scrapDeductedByVendor: 200 }).length >= 4);
});

test('CA Checklist 3: TDS 194C/194Q Thresholds, MSME 43B(h), Fixed Assets Schedule II + IT Act', () => {
  assert.equal(computeTdsDeduction({ section: '194C', entityType: 'COMPANY_OTHER', billTaxableAmount: 25000, fyCumulativePriorTaxable: 0 }).applicable, false);
  assert.equal(computeTdsDeduction({ section: '194C', entityType: 'COMPANY_OTHER', billTaxableAmount: 35000, fyCumulativePriorTaxable: 0 }).tdsAmount, 700); // 2%
  assert.equal(computeTdsDeduction({ section: '194C', entityType: 'INDIVIDUAL_HUF', billTaxableAmount: 20000, fyCumulativePriorTaxable: 90000 }).tdsAmount, 200); // 1% agg > 1L

  assert.equal(computeTdsDeduction({ section: '194Q', entityType: 'COMPANY_OTHER', billTaxableAmount: 1000000, fyCumulativePriorTaxable: 3500000 }).applicable, false);
  const qCross = computeTdsDeduction({ section: '194Q', entityType: 'COMPANY_OTHER', billTaxableAmount: 1000000, fyCumulativePriorTaxable: 4500000 });
  assert.equal(qCross.taxableBaseForTds, 500000); // ONLY excess over ₹50L!
  assert.equal(qCross.tdsAmount, 500);

  // Customized per-company TDS threshold & rate override
  const customTds = computeTdsDeduction({
    section: '194C', entityType: 'COMPANY_OTHER', billTaxableAmount: 25000, fyCumulativePriorTaxable: 0,
    config: { tds194cSingleThresholdInr: 20000, tds194cCompanyPct: 2.5 },
  });
  assert.equal(customTds.customized, true);
  assert.equal(customTds.applicable, true);
  assert.equal(customTds.tdsAmount, 625);

  assert.equal(computeMsmeDueDate('2026-11-01', 'SMALL', false, 60).dueDateIso, '2026-11-16'); // 15d
  assert.equal(computeMsmeDueDate('2026-11-01', 'SMALL', true, 60).dueDateIso, '2026-12-16');  // 45d
  assert.equal(computeMsmeDueDate('2026-11-01', 'MEDIUM', false, 60).msmeApplicable, false);

  const dep = calculateAnnualDepreciation({
    costInr: 100000, salvageValueInr: 10000, usefulLifeYears: 9, method: 'SLM',
    accumulatedDepInr: 0, acquisitionDateIso: '2026-11-15', fyEndDateIso: '2027-03-31',
    itBlockRatePct: 15, itOpeningWdvInr: 100000,
  });
  assert.equal(dep.schedule2BookDepInr, 10000);
  assert.equal(dep.itHalfYearRuleApplied, true);
  assert.equal(dep.itActDepInr, 7500);
});

test('CA Checklist 4: Rule 3(1) Hash-Chained Audit Edit Log & Inter-Company Consolidation Elimination', () => {
  const chain = new AuditLogChain();
  chain.append({ tenantId: 't1', companyId: 'c1', actorType: 'TENANT_USER', actorId: 'u1', action: 'POST', entityType: 'INV', entityId: '1' });
  chain.append({ tenantId: 't1', companyId: 'c1', actorType: 'TENANT_USER', actorId: 'u1', action: 'AMEND', entityType: 'INV', entityId: '1' });
  assert.deepEqual(chain.verifyIntegrity(), { intact: true, count: 2 });

  const cons = consolidateWithEliminations([{ companyCode: 'A', sales: 100000, purchases: 0, cogs: 60000 }, { companyCode: 'B', sales: 40000, purchases: 40000, cogs: 30000 }], 40000);
  assert.equal(cons.consolidatedNetSales, 100000);
});
