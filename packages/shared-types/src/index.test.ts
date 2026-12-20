import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRE_SEEDED_UOMS,
  generateCompanyCode,
  isValidGstin,
  isValidGstInvoiceNumber,
} from './index.ts';

test('PRE_SEEDED_UOMS includes all 29 standard units without duplicate codes', () => {
  assert.equal(PRE_SEEDED_UOMS.length, 29);
  const codes = new Set(PRE_SEEDED_UOMS.map((u) => u.code));
  assert.equal(codes.size, 29);
  assert.ok(codes.has('kg') && codes.has('m') && codes.has('L') && codes.has('sheet') && codes.has('coil'));
});

test('generateCompanyCode creates clean uppercase code and handles collisions', () => {
  const first = generateCompanyCode('Steel Storage Boxes Pvt Ltd');
  assert.equal(first, 'STEELSTORA');
  const second = generateCompanyCode('Steel Storage Boxes Pvt Ltd', new Set([first]));
  assert.equal(second, 'STEELSTORA2');
  const short = generateCompanyCode('A');
  assert.equal(short, 'AXX');
});

test('GSTIN and Rule 46 invoice number validators work', () => {
  assert.equal(isValidGstin('23ABCDE1234F1Z5'), true);
  assert.equal(isValidGstin('BADGSTIN'), false);
  assert.equal(isValidGstInvoiceNumber('INV/26-27/0112'), true);
  assert.equal(isValidGstInvoiceNumber('INV/2026-2027/0000112'), false);
});
