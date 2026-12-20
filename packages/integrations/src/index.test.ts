import test from 'node:test';
import assert from 'node:assert/strict';
import { OutboxRelay, SandboxEmailAdapter, SandboxGstGspAdapter } from './index.ts';

test('Sandbox GSP & Email adapters produce valid IRN, E-Way Bill and email records', async () => {
  const gsp = new SandboxGstGspAdapter();
  const irn = await gsp.generateIrn({
    companyGstin: '23ABCDE1234F1Z5', docNumber: 'INV/26-27/0001', docDate: '2026-12-20',
    buyerGstin: '23PQRSX5678L1Z2', taxableAmount: 15000, gstAmount: 2700,
  });
  assert.equal(irn.irn.length, 64);
  const ewb = await gsp.generateEwayBill({ irn: irn.irn, vehicleNo: 'MP09XX0001', distanceKm: 350 });
  assert.match(ewb.ewayBillNo, /^EWB-/);

  const mail = new SandboxEmailAdapter();
  await mail.send({ to: 'owner@steelbox.in', subject: 'Reset', text: 'Link...' });
  assert.equal(mail.sent.length, 1);
});

test('OutboxRelay processes valid jobs and dead-letters failing jobs after maxAttempts', async () => {
  const relay = new OutboxRelay(2);
  let ran = 0;
  relay.register('SEND_MAIL', async () => { ran++; });
  relay.register('FLAKY', async () => { throw new Error('upstream down'); });
  relay.enqueue('SEND_MAIL', { to: 'a@b.in' });
  relay.enqueue('FLAKY', {});

  const r1 = await relay.flush();
  assert.deepEqual(r1, { done: 1, retried: 1, deadLettered: 0 });
  const r2 = await relay.flush();
  assert.deepEqual(r2, { done: 0, retried: 0, deadLettered: 1 });
  assert.equal(ran, 1);
});
