export const PostingTrigger = {
  RECEIPT_TO_QC_HOLD: 'RECEIPT_TO_QC_HOLD',
  RECEIPT_DIRECT_TO_STORE: 'RECEIPT_DIRECT_TO_STORE',
  POST_QC_TO_STORE: 'POST_QC_TO_STORE',
  POST_QC_TO_REJECTED: 'POST_QC_TO_REJECTED',
  POST_PURCHASE_BILL_AP: 'POST_PURCHASE_BILL_AP',
  ISSUE_MATERIAL_TO_WIP: 'ISSUE_MATERIAL_TO_WIP',
  RECORD_OUTPUT_FG: 'RECORD_OUTPUT_FG',
  RECORD_SCRAP_RECOVERY: 'RECORD_SCRAP_RECOVERY',
  BOOK_ABNORMAL_LOSS: 'BOOK_ABNORMAL_LOSS',
  ISSUE_TO_JOB_WORKER: 'ISSUE_TO_JOB_WORKER',
  TRANSFER_JOB_WORKER_TO_JOB_WORKER: 'TRANSFER_JOB_WORKER_TO_JOB_WORKER',
  RECEIVE_FROM_JOB_WORKER: 'RECEIVE_FROM_JOB_WORKER',
  JOB_WORK_SCRAP_OR_LOSS: 'JOB_WORK_SCRAP_OR_LOSS',
  POST_JOB_WORK_SERVICE_BILL: 'POST_JOB_WORK_SERVICE_BILL',
  RESERVE_STOCK: 'RESERVE_STOCK',
  DISPATCH_STOCK_TO_TRANSIT: 'DISPATCH_STOCK_TO_TRANSIT',
  DELIVER_CONFIRM: 'DELIVER_CONFIRM',
  POST_SALES_INVOICE_AR_COGS: 'POST_SALES_INVOICE_AR_COGS',
} as const;
export type PostingTrigger = (typeof PostingTrigger)[keyof typeof PostingTrigger];

export const STOCK_MOVING_TRIGGERS = new Set<PostingTrigger>([
  PostingTrigger.RECEIPT_TO_QC_HOLD,
  PostingTrigger.RECEIPT_DIRECT_TO_STORE,
  PostingTrigger.POST_QC_TO_STORE,
  PostingTrigger.POST_QC_TO_REJECTED,
  PostingTrigger.ISSUE_MATERIAL_TO_WIP,
  PostingTrigger.RECORD_OUTPUT_FG,
  PostingTrigger.RECORD_SCRAP_RECOVERY,
  PostingTrigger.ISSUE_TO_JOB_WORKER,
  PostingTrigger.TRANSFER_JOB_WORKER_TO_JOB_WORKER,
  PostingTrigger.RECEIVE_FROM_JOB_WORKER,
  PostingTrigger.DISPATCH_STOCK_TO_TRANSIT,
]);

export const CostingMethod = {
  WEIGHTED_AVG: 'WEIGHTED_AVG',
  FIFO: 'FIFO',
  SPECIFIC_BATCH: 'SPECIFIC_BATCH',
  STANDARD: 'STANDARD',
  JOB_PROCESS: 'JOB_PROCESS',
} as const;
export type CostingMethod = (typeof CostingMethod)[keyof typeof CostingMethod];

export const JobWorkPattern = {
  STANDARD_OUT_RETURN: 'STANDARD_OUT_RETURN',
  VENDOR_TO_VENDOR: 'VENDOR_TO_VENDOR',
  OVERFLOW_SPLIT: 'OVERFLOW_SPLIT',
  VENDOR_SUPPLIED_MATL: 'VENDOR_SUPPLIED_MATL',
  SCRAP_RETAINED_OR_SOLD: 'SCRAP_RETAINED_OR_SOLD',
} as const;
export type JobWorkPattern = (typeof JobWorkPattern)[keyof typeof JobWorkPattern];

export const RbacAction = {
  VIEW: 'VIEW',
  CREATE: 'CREATE',
  EDIT: 'EDIT',
  SUBMIT: 'SUBMIT',
  APPROVE: 'APPROVE',
  CANCEL: 'CANCEL',
  AMEND: 'AMEND',
  EXPORT: 'EXPORT',
  PRINT: 'PRINT',
  SHARE: 'SHARE',
  QR_OVERRIDE: 'QR_OVERRIDE',
} as const;
export type RbacAction = (typeof RbacAction)[keyof typeof RbacAction];

export const ErrorCode = {
  QR_VERIFICATION_REQUIRED: 'QR_VERIFICATION_REQUIRED',
  QR_SIGNATURE_INVALID: 'QR_SIGNATURE_INVALID',
  QR_LABEL_EXHAUSTED: 'QR_LABEL_EXHAUSTED',
  QR_OVERRIDE_INCOMPLETE: 'QR_OVERRIDE_INCOMPLETE',
  OVERBILL_BLOCKED_GST_16_2_B: 'OVERBILL_BLOCKED_GST_16_2_B',
  IRN_LOCKED_24H: 'IRN_LOCKED_24H',
  PERIOD_LOCKED: 'PERIOD_LOCKED',
  NEGATIVE_STOCK_BLOCKED: 'NEGATIVE_STOCK_BLOCKED',
  UNBALANCED_JOURNAL: 'UNBALANCED_JOURNAL',
  REPORT_FIELD_DEPENDENCY_BLOCK: 'REPORT_FIELD_DEPENDENCY_BLOCK',
  TENANT_OWNER_IMMUTABLE: 'TENANT_OWNER_IMMUTABLE',
  STATUTORY_FIELD_LOCKED: 'STATUTORY_FIELD_LOCKED',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const LOCKED_STATUTORY_FIELDS = [
  'gstin',
  'hsn_sac_code',
  'cgst_amount',
  'sgst_amount',
  'igst_amount',
  'irn_number',
  'irn_qr_payload',
  'scan_proof_ids',
  'journal_balance',
] as const;

export interface UomDef {
  code: string;
  label: string;
  category: 'WEIGHT' | 'LENGTH' | 'AREA' | 'VOLUME' | 'COUNT' | 'PACKAGING' | 'TIME';
  baseFactor: number;
  decimalPrec: number;
}

/** Complete 29 pre-seeded manufacturing units (PRD v4.0 Sec 4.1). */
export const PRE_SEEDED_UOMS: readonly UomDef[] = [
  { code: 'kg', label: 'Kilogram', category: 'WEIGHT', baseFactor: 1, decimalPrec: 3 },
  { code: 'g', label: 'Gram', category: 'WEIGHT', baseFactor: 0.001, decimalPrec: 2 },
  { code: 'mg', label: 'Milligram', category: 'WEIGHT', baseFactor: 0.000001, decimalPrec: 2 },
  { code: 'MT', label: 'Metric Tonne', category: 'WEIGHT', baseFactor: 1000, decimalPrec: 4 },
  { code: 'm', label: 'Meter', category: 'LENGTH', baseFactor: 1, decimalPrec: 3 },
  { code: 'cm', label: 'Centimeter', category: 'LENGTH', baseFactor: 0.01, decimalPrec: 2 },
  { code: 'mm', label: 'Millimeter', category: 'LENGTH', baseFactor: 0.001, decimalPrec: 2 },
  { code: 'ft', label: 'Foot', category: 'LENGTH', baseFactor: 0.3048, decimalPrec: 3 },
  { code: 'in', label: 'Inch', category: 'LENGTH', baseFactor: 0.0254, decimalPrec: 3 },
  { code: 'sqm', label: 'Square Meter', category: 'AREA', baseFactor: 1, decimalPrec: 3 },
  { code: 'sqft', label: 'Square Foot', category: 'AREA', baseFactor: 0.092903, decimalPrec: 3 },
  { code: 'cum', label: 'Cubic Meter', category: 'VOLUME', baseFactor: 1, decimalPrec: 4 },
  { code: 'L', label: 'Litre', category: 'VOLUME', baseFactor: 1, decimalPrec: 3 },
  { code: 'ml', label: 'Millilitre', category: 'VOLUME', baseFactor: 0.001, decimalPrec: 1 },
  { code: 'pcs', label: 'Pieces', category: 'COUNT', baseFactor: 1, decimalPrec: 0 },
  { code: 'nos', label: 'Numbers', category: 'COUNT', baseFactor: 1, decimalPrec: 0 },
  { code: 'sheet', label: 'Sheet', category: 'COUNT', baseFactor: 1, decimalPrec: 0 },
  { code: 'roll', label: 'Roll', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'coil', label: 'Coil', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'box', label: 'Box', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'carton', label: 'Carton', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'drum', label: 'Drum', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'bag', label: 'Bag', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'pallet', label: 'Pallet', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'bundle', label: 'Bundle', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'set', label: 'Set', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'pair', label: 'Pair', category: 'PACKAGING', baseFactor: 1, decimalPrec: 0 },
  { code: 'hr', label: 'Hour', category: 'TIME', baseFactor: 1, decimalPrec: 2 },
  { code: 'min', label: 'Minute', category: 'TIME', baseFactor: 1 / 60, decimalPrec: 1 },
];

/** Auto-generates a unique uppercase company_code (3-20 chars) from company legal name (Q11). */
export function generateCompanyCode(companyName: string, existingCodes: ReadonlySet<string> = new Set()): string {
  const cleaned = companyName
    .toUpperCase()
    .replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|INC|CO|COMPANY|IND|INDIA|ENTERPRISES)\b/g, ' ')
    .replace(/[^A-Z0-9]+/g, '')
    .trim();
  const base = (cleaned.slice(0, 10) || 'COMPANY').padEnd(3, 'X');
  if (!existingCodes.has(base)) return base;
  for (let i = 2; i <= 9999; i++) {
    const candidate = `${base.slice(0, 20 - String(i).length)}${i}`;
    if (!existingCodes.has(candidate)) return candidate;
  }
  throw new Error('Unable to generate unique company code');
}

/** Round half-away-from-zero to fixed decimal places for financial math. */
export function roundMoney(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON * Math.sign(value || 1)) * factor) / factor;
}

/** Validate Indian GSTIN format (15 chars). */
export function isValidGstin(gstin: string): boolean {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin.toUpperCase());
}

/** Validate GST Rule 46 invoice number length (<= 16 chars). */
export function isValidGstInvoiceNumber(docNumber: string): boolean {
  return docNumber.length >= 1 && docNumber.length <= 16 && /^[A-Za-z0-9/-]+$/.test(docNumber);
}
