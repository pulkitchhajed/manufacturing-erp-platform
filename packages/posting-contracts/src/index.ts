import { ErrorCode, roundMoney } from '../../shared-types/src/index.ts';

export interface JournalLineDraft {
  account: string;
  debit: number;
  credit: number;
  memo?: string;
}

/** Asserts exact double-entry Dr == Cr invariant. */
export function assertBalanced(lines: readonly JournalLineDraft[]): { totalDebit: number; totalCredit: number } {
  const totalDebit = roundMoney(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = roundMoney(lines.reduce((s, l) => s + l.credit, 0));
  if (totalDebit !== totalCredit) {
    throw new Error(`${ErrorCode.UNBALANCED_JOURNAL}: Dr=${totalDebit} Cr=${totalCredit}`);
  }
  return { totalDebit, totalCredit };
}

/** 1. Material Inward (GRN) posts to QC_HOLD against GRNI clearing (fixes Draft 3 Screen 07/08). */
export function buildGrnReceiptJournal(receivedQty: number, unitRate: number): JournalLineDraft[] {
  const value = roundMoney(receivedQty * unitRate);
  const lines: JournalLineDraft[] = [
    { account: 'INV_QC_HOLD', debit: value, credit: 0 },
    { account: 'GRNI_CLEARING', debit: 0, credit: value },
  ];
  assertBalanced(lines);
  return lines;
}

/** 2. Partial QC Accept / Reject decision (fixes Screen 08 binary-only bug). */
export function buildQcDecisionJournal(acceptedQty: number, rejectedQty: number, unitRate: number): JournalLineDraft[] {
  const accVal = roundMoney(acceptedQty * unitRate);
  const rejVal = roundMoney(rejectedQty * unitRate);
  const total = roundMoney(accVal + rejVal);
  const lines: JournalLineDraft[] = [{ account: 'INV_QC_HOLD', debit: 0, credit: total }];
  if (accVal > 0) lines.push({ account: 'INV_RAW_STORE', debit: accVal, credit: 0 });
  if (rejVal > 0) lines.push({ account: 'INV_REJECTED', debit: rejVal, credit: 0 });
  assertBalanced(lines);
  return lines;
}

/**
 * 3. Purchase Bill 3-way match.
 * Blocks over-billing above received qty (GST Sec 16(2)(b)) unless a Debit Note claim is attached!
 */
export function buildPurchaseBillJournal(input: {
  receivedQty: number;
  billedQty: number;
  unitRate: number;
  gstRatePct: number;
  tdsRatePct?: number;
  debitNoteForShortage?: boolean;
}): { lines: JournalLineDraft[]; tdsAmount: number; netPayable: number } {
  if (input.billedQty > input.receivedQty && !input.debitNoteForShortage) {
    throw new Error(
      `${ErrorCode.OVERBILL_BLOCKED_GST_16_2_B}: Cannot claim ITC on ${input.billedQty} when only ${input.receivedQty} received.`,
    );
  }
  const taxable = roundMoney(input.receivedQty * input.unitRate);
  const gst = roundMoney(taxable * (input.gstRatePct / 100));
  const gross = roundMoney(taxable + gst);
  const tdsAmount = roundMoney(taxable * ((input.tdsRatePct ?? 0) / 100));
  const netPayable = roundMoney(gross - tdsAmount);

  const lines: JournalLineDraft[] = [
    { account: 'GRNI_CLEARING', debit: taxable, credit: 0 },
    { account: 'GST_INPUT', debit: gst, credit: 0 },
    { account: 'AP_SUPPLIER', debit: 0, credit: netPayable },
  ];
  if (tdsAmount > 0) lines.push({ account: 'TDS_PAYABLE', debit: 0, credit: tdsAmount });
  assertBalanced(lines);
  return { lines, tdsAmount, netPayable };
}

/** 4. Landed Cost / Freight allocation over RECEIVED qty (fixes Screen 09 math + GTA RCM 5%). */
export function computeLandedUnitCost(input: {
  receivedQty: number;
  goodsRate: number;
  freightBill: number;
  gtaRcm5Pct?: boolean;
}): { unitCost: number; displayUnitCost: number; rcmGst: number; lines: JournalLineDraft[] } {
  const goodsVal = roundMoney(input.receivedQty * input.goodsRate);
  const totalWithFreight = roundMoney(goodsVal + input.freightBill);
  const unitCost = totalWithFreight / input.receivedQty;
  const rcmGst = input.gtaRcm5Pct ? roundMoney(input.freightBill * 0.05) : 0;

  const lines: JournalLineDraft[] = [
    { account: 'INV_RAW_STORE', debit: input.freightBill, credit: 0, memo: 'Landed freight capitalized' },
    { account: 'AP_TRANSPORTER', debit: 0, credit: input.freightBill },
  ];
  if (rcmGst > 0) {
    lines.push({ account: 'GST_INPUT_RCM', debit: rcmGst, credit: 0 });
    lines.push({ account: 'GST_OUTPUT_RCM_LIABILITY', debit: 0, credit: rcmGst });
  }
  assertBalanced(lines);
  return { unitCost, displayUnitCost: roundMoney(unitCost, 2), rcmGst, lines };
}

/** 5. Production output with separate Abnormal Loss (Ind AS 2 / AS 2 compliant). */
export function computeAbnormalLoss(input: {
  stdMaterialQty: number;
  allowedNormalLossPct: number;
  actualUsedQty: number;
  unitCost: number;
}): { allowedNormalLossQty: number; abnormalLossQty: number; abnormalLossInr: number } {
  const allowedNormalLossQty = roundMoney(input.stdMaterialQty * (input.allowedNormalLossPct / 100), 4);
  const abnormalLossQty = roundMoney(Math.max(0, input.actualUsedQty - input.stdMaterialQty - allowedNormalLossQty), 4);
  const abnormalLossInr = roundMoney(abnormalLossQty * input.unitCost, 2);
  return { allowedNormalLossQty, abnormalLossQty, abnormalLossInr };
}

/** 6. Job Work return + service bill capitalization + TDS 194C + optional scrap deduction. */
export function buildJobWorkReturnJournal(input: {
  materialValue: number;
  processingCharge: number;
  gstOnServicePct: number;
  tds194cPct?: number;
  scrapDeductedByVendor?: number;
}): JournalLineDraft[] {
  const scrapDeduct = input.scrapDeductedByVendor ?? 0;
  const serviceNet = roundMoney(input.processingCharge - scrapDeduct);
  const gst = roundMoney(serviceNet * (input.gstOnServicePct / 100));
  const tds = roundMoney(serviceNet * ((input.tds194cPct ?? 0) / 100));
  const vendorPayable = roundMoney(serviceNet + gst - tds);
  const capitalizedTotal = roundMoney(input.materialValue + serviceNet);

  const lines: JournalLineDraft[] = [
    { account: 'INV_QC_HOLD', debit: capitalizedTotal, credit: 0 },
    { account: 'GST_INPUT', debit: gst, credit: 0 },
    { account: 'INV_JOB_WORK_VENDOR', debit: 0, credit: input.materialValue },
    { account: 'AP_JOB_WORKER', debit: 0, credit: vendorPayable },
  ];
  if (tds > 0) lines.push({ account: 'TDS_PAYABLE_194C', debit: 0, credit: tds });
  assertBalanced(lines);
  return lines;
}

/** 7. Check whether an already-posted Tax Invoice is locked under GST 24h IRN rule. */
export function assertInvoiceMutable(irnGeneratedAt: Date | null, now: Date = new Date()): void {
  if (!irnGeneratedAt) return;
  const elapsedHours = (now.getTime() - irnGeneratedAt.getTime()) / (1000 * 60 * 60);
  if (elapsedHours > 24) {
    throw new Error(`${ErrorCode.IRN_LOCKED_24H}: IRN issued >24h ago; issue a Credit Note or Debit Note instead.`);
  }
}

/** 8. MSME Sec 43B(h) due date calculator (Micro/Small only; Medium excluded!). */
export function computeMsmeDueDate(
  billDateIso: string,
  category: 'NONE' | 'MICRO' | 'SMALL' | 'MEDIUM',
  hasWrittenAgreement: boolean,
  agreedTermsDays: number,
): { dueDateIso: string; msmeApplicable: boolean; statutoryMaxDays: number | null } {
  const msmeApplicable = category === 'MICRO' || category === 'SMALL';
  const statutoryMaxDays = msmeApplicable ? (hasWrittenAgreement ? 45 : 15) : null;
  const effectiveDays = statutoryMaxDays !== null ? Math.min(agreedTermsDays, statutoryMaxDays) : agreedTermsDays;
  const d = new Date(`${billDateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + effectiveDays);
  return { dueDateIso: d.toISOString().slice(0, 10), msmeApplicable, statutoryMaxDays };
}
