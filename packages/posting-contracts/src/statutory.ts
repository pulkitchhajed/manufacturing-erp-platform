import { roundMoney } from '../../shared-types/src/index.ts';

// -----------------------------------------------------------------------------
// 1. GST Place-of-Supply Split: Intra-State (CGST + SGST) vs Inter-State (IGST)
// -----------------------------------------------------------------------------
export function computeGstSplit(input: {
  supplierStateCode: string; // first 2 digits of supplier GSTIN, e.g., '23' (MP)
  placeOfSupplyStateCode: string; // first 2 digits of buyer GSTIN / POS, e.g., '27' (MH)
  taxableAmount: number;
  gstRatePct: number;
}): { supplyType: 'INTRA_STATE' | 'INTER_STATE'; cgst: number; sgst: number; igst: number; totalTax: number } {
  const totalTax = roundMoney(input.taxableAmount * (input.gstRatePct / 100));
  if (input.supplierStateCode === input.placeOfSupplyStateCode) {
    const cgst = roundMoney(totalTax / 2);
    const sgst = roundMoney(totalTax - cgst); // avoids 1-paisa rounding leak!
    return { supplyType: 'INTRA_STATE', cgst, sgst, igst: 0, totalTax };
  }
  return { supplyType: 'INTER_STATE', cgst: 0, sgst: 0, igst: totalTax, totalTax };
}

// -----------------------------------------------------------------------------
// 2. TDS Sec 194C & Sec 194Q Cumulative FY Threshold Engine
// -----------------------------------------------------------------------------
export interface StatutoryTdsConfig {
  tds194cSingleThresholdInr: number;
  tds194cAggThresholdInr: number;
  tds194cIndividualPct: number;
  tds194cCompanyPct: number;
  tds194qThresholdInr: number;
  tds194qRatePct: number;
}

export const DEFAULT_INDIA_TDS_CONFIG: StatutoryTdsConfig = {
  tds194cSingleThresholdInr: 30_000,
  tds194cAggThresholdInr: 100_000,
  tds194cIndividualPct: 1,
  tds194cCompanyPct: 2,
  tds194qThresholdInr: 5_000_000,
  tds194qRatePct: 0.1,
};

export function computeTdsDeduction(input: {
  section: '194C' | '194Q';
  entityType: 'INDIVIDUAL_HUF' | 'COMPANY_OTHER';
  billTaxableAmount: number;
  fyCumulativePriorTaxable: number;
  config?: Partial<StatutoryTdsConfig>;
}): { applicable: boolean; taxableBaseForTds: number; ratePct: number; tdsAmount: number; reason: string; customized: boolean } {
  const cfg: StatutoryTdsConfig = { ...DEFAULT_INDIA_TDS_CONFIG, ...input.config };
  const customized = Boolean(input.config && Object.keys(input.config).length > 0);
  if (input.section === '194C') {
    const singleHit = input.billTaxableAmount > cfg.tds194cSingleThresholdInr;
    const aggHit = input.fyCumulativePriorTaxable + input.billTaxableAmount > cfg.tds194cAggThresholdInr;
    if (!singleHit && !aggHit) {
      return { applicable: false, taxableBaseForTds: 0, ratePct: 0, tdsAmount: 0, reason: `Below 194C threshold (₹${cfg.tds194cSingleThresholdInr} single / ₹${cfg.tds194cAggThresholdInr} FY).`, customized };
    }
    const ratePct = input.entityType === 'INDIVIDUAL_HUF' ? cfg.tds194cIndividualPct : cfg.tds194cCompanyPct;
    const tdsAmount = roundMoney(input.billTaxableAmount * (ratePct / 100));
    return { applicable: true, taxableBaseForTds: input.billTaxableAmount, ratePct, tdsAmount, reason: singleHit ? `Single bill > ₹${cfg.tds194cSingleThresholdInr}` : `FY aggregate > ₹${cfg.tds194cAggThresholdInr}`, customized };
  }

  // Sec 194Q: deduct ONLY on the amount EXCEEDING threshold in the FY!
  const THRESHOLD = cfg.tds194qThresholdInr;
  const newCum = input.fyCumulativePriorTaxable + input.billTaxableAmount;
  if (newCum <= THRESHOLD) {
    return { applicable: false, taxableBaseForTds: 0, ratePct: 0, tdsAmount: 0, reason: `Below 194Q ₹${THRESHOLD} FY threshold.`, customized };
  }
  const excess = input.fyCumulativePriorTaxable >= THRESHOLD
    ? input.billTaxableAmount
    : roundMoney(newCum - THRESHOLD);
  const tdsAmount = roundMoney(excess * (cfg.tds194qRatePct / 100));
  return { applicable: true, taxableBaseForTds: excess, ratePct: cfg.tds194qRatePct, tdsAmount, reason: `194Q applies on excess over ₹${THRESHOLD}`, customized };
}

// -----------------------------------------------------------------------------
// 3. Costing Method Engines (FIFO, Weighted Avg, Specific Batch, Standard Variance)
// -----------------------------------------------------------------------------
export interface CostLayer {
  batchCode: string;
  qty: number;
  unitCost: number;
}

export function consumeFifoLayers(
  layers: readonly CostLayer[],
  issueQty: number,
): { issuedValue: number; avgIssuedUnitCost: number; remainingLayers: CostLayer[] } {
  let needed = issueQty;
  let issuedValue = 0;
  const remainingLayers: CostLayer[] = [];

  for (const layer of layers) {
    if (needed <= 0) {
      remainingLayers.push({ ...layer });
      continue;
    }
    const take = Math.min(layer.qty, needed);
    issuedValue += take * layer.unitCost;
    needed -= take;
    const left = roundMoney(layer.qty - take, 4);
    if (left > 0) remainingLayers.push({ ...layer, qty: left });
  }
  if (needed > 0) throw new Error(`INSUFFICIENT_FIFO_STOCK: short by ${needed}`);
  const roundedVal = roundMoney(issuedValue);
  return { issuedValue: roundedVal, avgIssuedUnitCost: issueQty > 0 ? roundedVal / issueQty : 0, remainingLayers };
}

export function computeWeightedAverage(prevQty: number, prevAvgCost: number, receiptQty: number, receiptUnitCost: number): number {
  const totalQty = prevQty + receiptQty;
  if (totalQty <= 0) return 0;
  return roundMoney(((prevQty * prevAvgCost) + (receiptQty * receiptUnitCost)) / totalQty, 6);
}

export function computeSpecificBatchCost(layers: readonly CostLayer[], batchCode: string, issueQty: number): number {
  const layer = layers.find((l) => l.batchCode === batchCode);
  if (!layer || layer.qty < issueQty) throw new Error(`INSUFFICIENT_BATCH_STOCK:${batchCode}`);
  return roundMoney(issueQty * layer.unitCost);
}

export function computeStandardCostVariances(input: {
  stdQty: number;
  actualQty: number;
  stdRate: number;
  actualRate: number;
}): { priceVarianceInr: number; usageVarianceInr: number; totalVarianceInr: number; favorable: boolean } {
  // Convention: positive = adverse/unfavorable cost increase, negative = favorable saving
  const priceVarianceInr = roundMoney((input.actualRate - input.stdRate) * input.actualQty);
  const usageVarianceInr = roundMoney((input.actualQty - input.stdQty) * input.stdRate);
  const totalVarianceInr = roundMoney(priceVarianceInr + usageVarianceInr);
  return { priceVarianceInr, usageVarianceInr, totalVarianceInr, favorable: totalVarianceInr < 0 };
}
