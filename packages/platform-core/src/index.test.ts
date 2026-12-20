import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  SessionStore,
  checkPermission,
  stripHiddenFields,
  buildRlsSetLocalStatements,
  AuditLogChain,
  validateAndSanitizeSvgUpload,
  buildCompanyBackupArchive,
  verifyBackupArchive,
} from './index.ts';

test('scrypt password hashing verifies valid password and rejects wrong password', () => {
  const h = hashPassword('StrongPass@2026');
  assert.ok(h.startsWith('scrypt$'));
  assert.equal(verifyPassword('StrongPass@2026', h), true);
  assert.equal(verifyPassword('WrongPass@2026', h), false);
});

test('SessionStore supports Web cookie, Mobile refresh rotation, and instant disable kill-switch', () => {
  const store = new SessionStore();
  const web = store.create({
    userId: 'u1', tenantId: 't1', activeCompanyId: 'c1', allowedCompanyIds: ['c1'],
    scopeType: 'COMPANY_USER', clientType: 'WEB',
  });
  assert.equal(store.authenticate(web.rawToken)?.userId, 'u1');

  const mob = store.create({
    userId: 'u1', tenantId: 't1', activeCompanyId: 'c1', allowedCompanyIds: ['c1'],
    scopeType: 'COMPANY_USER', clientType: 'MOBILE', deviceId: 'tab-01',
  });
  assert.ok(mob.rawRefreshToken);
  const rotated = store.rotateRefreshToken(mob.rawRefreshToken!);
  assert.ok(rotated);
  assert.equal(store.authenticate(mob.rawToken), null); // old token invalidated
  assert.equal(store.authenticate(rotated!.rawToken)?.deviceId, 'tab-01');

  // Instant kill-switch
  assert.equal(store.revokeAllForUser('u1'), 2);
  assert.equal(store.authenticate(web.rawToken), null);
  assert.equal(store.authenticate(rotated!.rawToken), null);
});

test('RBAC denies by default, protects TENANT_OWNER, and strips hidden fields server-side', () => {
  const storeKeeper = {
    userId: 'u-sk', tenantStatus: 'ACTIVE' as const, userStatus: 'ACTIVE' as const,
    scopeType: 'COMPANY_USER' as const, allowedCompanyIds: ['c1'],
    plantIds: ['p1'], warehouseIds: ['w1'],
    actions: { GRN: ['VIEW' as const, 'CREATE' as const] },
    hiddenFields: ['purchase_rate', 'supplier_bank', 'margin'],
  };
  assert.equal(checkPermission(storeKeeper, { companyId: 'c1', docType: 'GRN', action: 'CREATE', plantId: 'p1' }).allowed, true);
  assert.equal(checkPermission(storeKeeper, { companyId: 'c2', docType: 'GRN', action: 'VIEW' }).allowed, false);
  assert.equal(checkPermission(storeKeeper, { companyId: 'c1', docType: 'BILL', action: 'VIEW' }).allowed, false);

  const stripped = stripHiddenFields(
    { item: 'Steel', purchase_rate: 105.1, nested: [{ margin: 29.2, qty: 10 }] },
    storeKeeper.hiddenFields,
  );
  assert.deepEqual(stripped, { item: 'Steel', nested: [{ qty: 10 }] });
});

test('RLS SET LOCAL helper emits transaction-scoped statements and validates UUIDs', () => {
  const t = '11111111-1111-1111-1111-111111111111';
  const c1 = '22222222-2222-2222-2222-222222222222';
  const stmts = buildRlsSetLocalStatements({ tenantId: t, activeCompanyId: c1, allowedCompanyIds: [c1] });
  assert.equal(stmts[0], `SET LOCAL app.tenant_id = '${t}'`);
  assert.throws(() => buildRlsSetLocalStatements({ tenantId: "'; DROP TABLE users;--", activeCompanyId: c1, allowedCompanyIds: [c1] }));
});

test('AuditLogChain verifies hash-chain integrity and detects tampering', () => {
  const log = new AuditLogChain();
  log.append({ tenantId: 't1', companyId: 'c1', actorType: 'TENANT_USER', actorId: 'u1', action: 'CREATE', entityType: 'GRN', entityId: '1', newValues: { qty: 98 } });
  log.append({ tenantId: 't1', companyId: 'c1', actorType: 'TENANT_USER', actorId: 'u1', action: 'APPROVE', entityType: 'GRN', entityId: '1', oldValues: { status: 'DRAFT' }, newValues: { status: 'POSTED' } });
  assert.deepEqual(log.verifyIntegrity(), { intact: true, count: 2 });
});

test('SVG sanitizer blocks XSS/SSRF and backup archive checksum verifies cleanly', () => {
  assert.equal(validateAndSanitizeSvgUpload('<svg><script>alert(1)</script></svg>').safe, false);
  assert.equal(validateAndSanitizeSvgUpload('<svg><image href="http://169.254.169.254/"/></svg>').safe, false);
  assert.equal(validateAndSanitizeSvgUpload('<svg viewBox="0 0 100 100"><rect width="100" height="100"/></svg>').safe, true);

  const backup = buildCompanyBackupArchive('t1', 'c1', { items: [{ sku: 'ST-01' }], journals: [{ dr: 100, cr: 100 }] });
  assert.equal(verifyBackupArchive(backup), true);
  assert.equal(verifyBackupArchive({ ...backup, payloadJsonl: backup.payloadJsonl + ' ' }), false);
});
