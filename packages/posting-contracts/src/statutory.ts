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
export function computeTdsDeduction(input: {
  section: '194C' | '194Q';
  entityType: 'INDIVIDUAL_HUF' | 'COMPANY_OTHER';
  billTaxableAmount: number;
  fyCumulativePriorTaxable: number;
}): { applicable: boolean; taxableBaseForTds: number; ratePct: number; tdsAmount: number; reason: string } {
  if (input.section === '194C') {
    const singleHit = input.billTaxableAmount > 30_000;
    const aggHit = input.fyCumulativePriorTaxable + input.billTaxableAmount > 100_000;
    if (!singleHit && !aggHit) {
      return { applicable: false, taxableBaseForTds: 0, ratePct: 0, tdsAmount: 0, reason: 'Below 194C threshold (₹30k single / ₹1L FY).' };
    }
    const ratePct = input.entityType === 'INDIVIDUAL_HUF' ? 1 : 2;
    const tdsAmount = roundMoney(input.billTaxableAmount * (ratePct / 100));
    return { applicable: true, taxableBaseForTds: input.billTaxableAmount, ratePct, tdsAmount, reason: singleHit ? 'Single bill > ₹30,000' : 'FY aggregate > ₹1,00,000' };
  }

  // Sec 194Q: 0.1% ONLY on the amount EXCEEDING ₹50,00,000 in the FY!
  const THRESHOLD = 5_000_000;
  const newCum = input.fyCumulativePriorTaxable + input.billTaxableAmount;
  if (newCum <= THRESHOLD) {
    return { applicable: false, taxableBaseForTds: 0, ratePct: 0, tdsAmount: 0, reason: 'Below 194Q ₹50L FY threshold.' };
  }
  const excess = input.fyCumulativePriorTaxable >= THRESHOLD
    ? input.billTaxableAmount
    : roundMoney(newCum - THRESHOLD);
  const tdsAmount = roundMoney(excess * 0.001);
  return { applicable: true, taxableBaseForTds: excess, ratePct: 0.1, tdsAmount, reason: '194Q applies on excess over ₹50,00,000' };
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
