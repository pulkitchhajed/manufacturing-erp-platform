import { createHmac, timingSafeEqual } from 'node:crypto';
import { ErrorCode } from '../../shared-types/src/index.ts';

const QR_PREFIX = 'ERP1';

/**
 * Generates a compact signed QR payload: ERP1:<labelCode>:<8-char-HMAC>
 * Keeps payload <= 32 chars so even 25x15 mm thermal stickers stay crisp,
 * with zero prices/GST/customer PII exposed in plaintext.
 */
export function signQrPayload(labelCode: string, secret: string): string {
  const normalized = labelCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,18}$/.test(normalized)) {
    throw new Error(`Invalid labelCode: ${labelCode}`);
  }
  const sig = computeShortSig(normalized, secret);
  return `${QR_PREFIX}:${normalized}:${sig}`;
}

export function verifyQrPayload(
  payload: string,
  secret: string,
): { valid: true; labelCode: string } | { valid: false; error: string } {
  const parts = payload.trim().split(':');
  if (parts.length !== 3 || parts[0] !== QR_PREFIX) {
    return { valid: false, error: ErrorCode.QR_SIGNATURE_INVALID };
  }
  const [, labelCode, providedSig] = parts;
  if (!labelCode || !providedSig) {
    return { valid: false, error: ErrorCode.QR_SIGNATURE_INVALID };
  }
  const expectedSig = computeShortSig(labelCode, secret);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, error: ErrorCode.QR_SIGNATURE_INVALID };
  }
  return { valid: true, labelCode };
}

function computeShortSig(labelCode: string, secret: string): string {
  return createHmac('sha256', secret).update(`${QR_PREFIX}:${labelCode}`).digest('hex').slice(0, 8).toUpperCase();
}

export interface ScanProofInput {
  scannedPayload?: string;
  typedQty?: number;
  expectedItemId: string;
  labelItemId?: string;
  labelRemainingQty?: number;
  isOverride?: boolean;
  overrideReason?: string;
  overridePhotoS3?: string;
  approvedByRole?: string;
}

const ALLOWED_OVERRIDE_ROLES = new Set(['SHIFT_SUPERVISOR', 'STORE_MANAGER', 'TENANT_OWNER']);

/**
 * Enforces the mandatory QR + Typed Qty verification gate (PRD v4.0 Q43/Q44).
 */
export function verifyScanGate(
  input: ScanProofInput,
  secret: string,
): { ok: true; mode: 'QR_VERIFIED' | 'SUPERVISOR_OVERRIDE'; qty: number } | { ok: false; code: string; message: string } {
  if (input.isOverride) {
    if (!input.overrideReason || !input.overridePhotoS3 || !input.approvedByRole || !ALLOWED_OVERRIDE_ROLES.has(input.approvedByRole)) {
      return {
        ok: false,
        code: ErrorCode.QR_OVERRIDE_INCOMPLETE,
        message: 'Override requires reason, photo evidence, and Shift Supervisor/Store Manager/Tenant Owner approval.',
      };
    }
    if (!input.typedQty || input.typedQty <= 0) {
      return { ok: false, code: ErrorCode.QR_VERIFICATION_REQUIRED, message: 'Typed quantity must be greater than zero.' };
    }
    return { ok: true, mode: 'SUPERVISOR_OVERRIDE', qty: input.typedQty };
  }

  if (!input.scannedPayload || !input.typedQty || input.typedQty <= 0) {
    return {
      ok: false,
      code: ErrorCode.QR_VERIFICATION_REQUIRED,
      message: 'Both QR scan and typed quantity confirmation are mandatory for every stock movement.',
    };
  }

  const check = verifyQrPayload(input.scannedPayload, secret);
  if (!check.valid) {
    return { ok: false, code: ErrorCode.QR_SIGNATURE_INVALID, message: 'QR signature is invalid or forged.' };
  }
  if (input.labelItemId && input.labelItemId !== input.expectedItemId) {
    return { ok: false, code: ErrorCode.QR_VERIFICATION_REQUIRED, message: 'Scanned QR belongs to a different item.' };
  }
  if (input.labelRemainingQty !== undefined && input.typedQty > input.labelRemainingQty) {
    return {
      ok: false,
      code: ErrorCode.QR_LABEL_EXHAUSTED,
      message: `Typed qty (${input.typedQty}) exceeds remaining label qty (${input.labelRemainingQty}).`,
    };
  }
  return { ok: true, mode: 'QR_VERIFIED', qty: input.typedQty };
}

/** Compute split/remnant label quantities (e.g., 100 kg coil -> 40 kg consumed + 60 kg remnant). */
export function computeRemnantSplit(remainingQty: number, consumeQty: number): {
  consumed: number;
  remnant: number;
  needsRemnantLabel: boolean;
  newParentStatus: 'PARTIALLY_CONSUMED' | 'CONSUMED';
} {
  if (consumeQty <= 0 || consumeQty > remainingQty) {
    throw new Error(`Invalid consume qty ${consumeQty} for remaining ${remainingQty}`);
  }
  const remnant = Math.round((remainingQty - consumeQty) * 10000) / 10000;
  return {
    consumed: consumeQty,
    remnant,
    needsRemnantLabel: remnant > 0,
    newParentStatus: remnant > 0 ? 'PARTIALLY_CONSUMED' : 'CONSUMED',
  };
}

export interface ThermalLabelData {
  companyName: string;
  itemName: string;
  batchCode: string;
  qtyText: string;
  labelCode: string;
  qrPayload: string;
}

/** Zebra ZPL thermal label output (4x2 inch / 203 dpi). */
export function renderZplLabel(data: ThermalLabelData): string {
  return [
    '^XA',
    '^PW812',
    '^LL406',
    `^FO30,24^A0N,28,28^FD${data.companyName.slice(0, 28)}^FS`,
    `^FO30,66^A0N,36,36^FD${data.itemName.slice(0, 24)}^FS`,
    `^FO30,118^A0N,28,28^FDBatch: ${data.batchCode}^FS`,
    `^FO30,160^A0N,32,32^FDQty: ${data.qtyText}^FS`,
    `^FO30,210^A0N,24,24^FDID: ${data.labelCode}^FS`,
    `^FO530,60^BQN,2,6^FDQA,${data.qrPayload}^FS`,
    '^XZ',
  ].join('\n');
}

/** TSC/Godex TSPL thermal label output. */
export function renderTsplLabel(data: ThermalLabelData): string {
  return [
    'SIZE 100 mm,50 mm',
    'GAP 3 mm,0 mm',
    'CLS',
    `TEXT 24,20,"3",0,1,1,"${data.companyName.slice(0, 28)}"`,
    `TEXT 24,60,"4",0,1,1,"${data.itemName.slice(0, 24)}"`,
    `TEXT 24,110,"3",0,1,1,"Batch: ${data.batchCode}"`,
    `TEXT 24,150,"3",0,1,1,"Qty: ${data.qtyText}"`,
    `TEXT 24,195,"2",0,1,1,"${data.labelCode}"`,
    `QRCODE 540,55,M,6,A,0,"${data.qrPayload}"`,
    'PRINT 1,1',
  ].join('\n');
}
