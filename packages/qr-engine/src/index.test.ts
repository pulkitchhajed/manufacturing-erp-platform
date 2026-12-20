import test from 'node:test';
import assert from 'node:assert/strict';
import {
  signQrPayload,
  verifyQrPayload,
  verifyScanGate,
  computeRemnantSplit,
  renderZplLabel,
  renderTsplLabel,
} from './index.ts';

const SECRET = 'unit-test-hmac-secret-key';

test('signed QR payload is compact (<=32 chars) and detects tampering', () => {
  const payload = signQrPayload('LB-2612-00491', SECRET);
  assert.ok(payload.length <= 32, `Expected <=32 chars, got ${payload.length}`);
  assert.deepEqual(verifyQrPayload(payload, SECRET), { valid: true, labelCode: 'LB-2612-00491' });
  assert.equal(verifyQrPayload(payload.replace('491', '492'), SECRET).valid, false);
  assert.equal(verifyQrPayload(payload, 'wrong-secret').valid, false);
});

test('mandatory QR + typed qty gate blocks bypasses and wrong items', () => {
  const qr = signQrPayload('LB-2612-00100', SECRET);

  // Missing typed qty
  const noQty = verifyScanGate({ scannedPayload: qr, expectedItemId: 'ITEM-A' }, SECRET);
  assert.equal(noQty.ok, false);

  // Wrong item
  const wrongItem = verifyScanGate(
    { scannedPayload: qr, typedQty: 10, expectedItemId: 'ITEM-A', labelItemId: 'ITEM-B' },
    SECRET,
  );
  assert.equal(wrongItem.ok, false);

  // Exceeds remaining qty
  const tooMuch = verifyScanGate(
    { scannedPayload: qr, typedQty: 50, expectedItemId: 'ITEM-A', labelItemId: 'ITEM-A', labelRemainingQty: 40 },
    SECRET,
  );
  assert.equal(tooMuch.ok, false);

  // Valid QR + typed qty
  const ok = verifyScanGate(
    { scannedPayload: qr, typedQty: 40, expectedItemId: 'ITEM-A', labelItemId: 'ITEM-A', labelRemainingQty: 100 },
    SECRET,
  );
  assert.deepEqual(ok, { ok: true, mode: 'QR_VERIFIED', qty: 40 });
});

test('damaged-label override requires photo, reason, and authorized role', () => {
  const badRole = verifyScanGate(
    { isOverride: true, typedQty: 10, expectedItemId: 'A', overrideReason: 'Torn', overridePhotoS3: 's3://p.jpg', approvedByRole: 'OPERATOR' },
    SECRET,
  );
  assert.equal(badRole.ok, false);

  const valid = verifyScanGate(
    { isOverride: true, typedQty: 10, expectedItemId: 'A', overrideReason: 'Oil-stained', overridePhotoS3: 's3://p.jpg', approvedByRole: 'SHIFT_SUPERVISOR' },
    SECRET,
  );
  assert.deepEqual(valid, { ok: true, mode: 'SUPERVISOR_OVERRIDE', qty: 10 });
});

test('remnant split and ZPL/TSPL thermal rendering work', () => {
  assert.deepEqual(computeRemnantSplit(100, 40), {
    consumed: 40,
    remnant: 60,
    needsRemnantLabel: true,
    newParentStatus: 'PARTIALLY_CONSUMED',
  });
  const qr = signQrPayload('LB-2612-00491', SECRET);
  const data = {
    companyName: 'Steel Storage Boxes Pvt Ltd',
    itemName: 'Steel Sheet 1.2 mm',
    batchCode: 'B-2611-04',
    qtyText: '98 kg',
    labelCode: 'LB-2612-00491',
    qrPayload: qr,
  };
  assert.match(renderZplLabel(data), /\^BQN,2,6\^FDQA,ERP1:LB-2612-00491:/);
  assert.match(renderTsplLabel(data), /QRCODE 540,55,M,6,A,0,"ERP1:LB-2612-00491:/);
});
